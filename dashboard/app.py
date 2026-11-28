"""
PriceWatch AI - Control Center (dashboard)

One page that brings the whole system together:
  - market position per product (from PostgreSQL)
  - controls for the demo competitor stores
  - AI alerts and their approval status
  - "Ask AI" chat (proxied to the n8n chat agent)
  - weekly AI reports
  - buttons that start n8n workflows, and links to Slack / n8n

The dashboard only *reads* pricing data. Prices change through n8n (after a Slack approval),
and competitor prices change through the demo stores.
"""

import logging
import os
import re
import threading
import time
from decimal import Decimal

import psycopg
import requests
from flask import Flask, jsonify, request, send_from_directory
from psycopg.rows import dict_row

app = Flask(__name__, static_folder="static", static_url_path="/static")
log = logging.getLogger("dashboard")
logging.basicConfig(level=logging.INFO)

DB = dict(
    host=os.environ.get("DB_HOST", "postgres"),
    port=int(os.environ.get("DB_PORT", 5432)),
    dbname=os.environ.get("DB_NAME", "pricewatch"),
    user=os.environ.get("POSTGRES_USER", "pricewatch_admin"),
    password=os.environ.get("POSTGRES_PASSWORD", ""),
)
N8N_INTERNAL = os.environ.get("N8N_INTERNAL_URL", "http://n8n:5678").rstrip("/")
N8N_PUBLIC = os.environ.get("N8N_PUBLIC_URL", "http://localhost:5678").rstrip("/")
STORE_INTERNAL = os.environ.get("DEMO_STORE_URL", "http://demo-store:5000").rstrip("/")
STORE_PUBLIC = os.environ.get("DEMO_STORE_PUBLIC_URL", "http://localhost:5000").rstrip("/")
SLACK_TOKEN = os.environ.get("SLACK_BOT_TOKEN", "")
SLACK_CHANNEL = os.environ.get("SLACK_CHANNEL", "price-alerts").lstrip("#")

WEBHOOK_SCRAPER = "pricewatch-run-scraper"
WEBHOOK_REPORT = "pricewatch-weekly-report"
WEBHOOK_CHAT = "pricewatch-chat"


# ------------------------------------------------------------------ database
def query(sql, params=None):
    with psycopg.connect(**DB, row_factory=dict_row, connect_timeout=5) as conn:
        with conn.cursor() as cur:
            cur.execute(sql, params)
            rows = cur.fetchall() if cur.description else []
    return [{k: (float(v) if isinstance(v, Decimal) else v) for k, v in r.items()} for r in rows]


def ensure_schema():
    """Older installs were created before weekly reports were stored; add the table if missing."""
    for attempt in range(20):
        try:
            with psycopg.connect(**DB, connect_timeout=5) as conn:
                conn.execute("""
                    CREATE TABLE IF NOT EXISTS ai_reports (
                        id          BIGSERIAL PRIMARY KEY,
                        period      TEXT NOT NULL,
                        body        TEXT NOT NULL,
                        created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
                    )""")
                conn.execute("GRANT SELECT ON ai_reports TO pricewatch_readonly")
            return
        except Exception as exc:  # database still starting
            log.info("waiting for database (%s)", exc)
            time.sleep(2)


# ------------------------------------------------------------------ slack link
_slack_cache = {"url": None, "at": 0}


def slack_channel_url():
    """Find the #channel link once, using the bot token (auth.test + conversations.list)."""
    if _slack_cache["url"] and time.time() - _slack_cache["at"] < 3600:
        return _slack_cache["url"]
    url = "https://app.slack.com/client"
    if SLACK_TOKEN.startswith("xoxb-"):
        try:
            h = {"Authorization": f"Bearer {SLACK_TOKEN}"}
            auth = requests.post("https://slack.com/api/auth.test", headers=h, timeout=5).json()
            team = auth.get("team_id") if auth.get("ok") else None
            if team:
                url = f"https://app.slack.com/client/{team}"
                cursor = ""
                for _ in range(10):
                    r = requests.get("https://slack.com/api/conversations.list", headers=h, timeout=5,
                                     params={"limit": 200, "exclude_archived": "true", "cursor": cursor}).json()
                    match = next((c for c in r.get("channels", []) if c.get("name") == SLACK_CHANNEL), None)
                    if match:
                        url = f"https://app.slack.com/client/{team}/{match['id']}"
                        break
                    cursor = (r.get("response_metadata") or {}).get("next_cursor", "")
                    if not cursor:
                        break
        except (requests.RequestException, ValueError, KeyError, TypeError) as exc:
            log.warning("slack lookup failed: %s", exc)
    _slack_cache.update(url=url, at=time.time())
    return url


# ------------------------------------------------------------------ helpers
STORE_KEY = re.compile(r"/([a-z0-9-]+)/product/([a-z0-9-]+)")


def store_prices():
    try:
        return requests.get(f"{STORE_INTERNAL}/api/prices", timeout=4).json()
    except requests.RequestException:
        return {}


def iso(v):
    return v.isoformat() if hasattr(v, "isoformat") else v


# ------------------------------------------------------------------ pages
@app.get("/")
def index():
    return send_from_directory(app.static_folder, "index.html")


@app.get("/health")
def health():
    return "ok"


# ------------------------------------------------------------------ state
@app.get("/api/state")
def state():
    try:
        products = query("""
            SELECT id, sku, name, our_price::float AS our_price, min_price::float AS min_price, updated_at
            FROM our_products ORDER BY name""")
        listings = query("""
            SELECT l.id AS listing_id, l.product_id, l.competitor, l.url, l.active,
                   h.price::float AS price, h.in_stock, h.scraped_at, h.extracted_by
            FROM competitor_listings l
            LEFT JOIN LATERAL (
                SELECT price, in_stock, scraped_at, extracted_by FROM price_history
                WHERE listing_id = l.id ORDER BY scraped_at DESC LIMIT 1) h ON true
            ORDER BY l.competitor""")
        alerts = query("""
            SELECT a.id, a.alert_type, a.old_price::float AS old_price, a.new_price::float AS new_price,
                   a.change_pct::float AS change_pct, a.ai_summary, a.ai_action,
                   a.recommended_price::float AS recommended_price, a.status, a.created_at, a.decided_at,
                   l.competitor, p.name AS product, p.sku, p.our_price::float AS our_price_now
            FROM price_alerts a
            JOIN competitor_listings l ON l.id = a.listing_id
            JOIN our_products p ON p.id = l.product_id
            ORDER BY a.created_at DESC LIMIT 60""")
        changes = query("""
            SELECT c.old_price::float AS old_price, c.new_price::float AS new_price, c.changed_at, p.name AS product
            FROM our_price_changes c JOIN our_products p ON p.id = c.product_id
            ORDER BY c.changed_at DESC LIMIT 20""")
        errors = query("""
            SELECT e.error, e.created_at, l.competitor, p.name AS product
            FROM scrape_errors e
            LEFT JOIN competitor_listings l ON l.id = e.listing_id
            LEFT JOIN our_products p ON p.id = l.product_id
            WHERE e.created_at > now() - interval '7 days'
            ORDER BY e.created_at DESC LIMIT 20""")
        last = query("SELECT max(scraped_at) AS at, count(*) FILTER (WHERE scraped_at > now() - interval '1 day') AS today FROM price_history")
        reports = query("SELECT id, period, body, created_at FROM ai_reports ORDER BY created_at DESC LIMIT 10")
    except psycopg.Error as exc:
        return jsonify(error=f"Database not reachable: {exc.__class__.__name__}"), 503

    live = store_prices()
    by_product = {p["id"]: {**p, "updated_at": iso(p["updated_at"]), "listings": []} for p in products}
    for l in listings:
        m = STORE_KEY.search(l["url"] or "")
        store, slug = (m.group(1), m.group(2)) if m else (None, None)
        live_row = (live.get(store) or {}).get(slug) if store else None
        by_product[l["product_id"]]["listings"].append({
            "listing_id": l["listing_id"], "competitor": l["competitor"], "active": l["active"],
            "price": l["price"], "in_stock": l["in_stock"], "scraped_at": iso(l["scraped_at"]),
            "extracted_by": l["extracted_by"], "store": store, "slug": slug,
            "live_price": live_row[0] if live_row else None,
            "live_in_stock": live_row[1] if live_row else None,
            "public_url": (l["url"] or "").replace(STORE_INTERNAL, STORE_PUBLIC),
        })

    for rows in (alerts, changes, errors, reports):
        for r in rows:
            for k in ("created_at", "decided_at", "changed_at"):
                if k in r:
                    r[k] = iso(r[k])

    return jsonify(
        products=list(by_product.values()),
        alerts=alerts, changes=changes, errors=errors, reports=reports,
        last_check=iso(last[0]["at"]) if last else None,
        demo_store_online=bool(live),
    )


@app.get("/api/links")
def links():
    wf = lambda wid: f"{N8N_PUBLIC}/workflow/{wid}"
    return jsonify(
        slack=slack_channel_url(),
        n8n=N8N_PUBLIC,
        scraper=wf("pw01DailyScraper"),
        alerts=wf("pw02PriceAlertAI"),
        report=wf("pw03WeeklyReport"),
        chat_workflow=wf("pw04ChatAgentWeb"),
        executions=f"{N8N_PUBLIC}/home/executions",
        chat_page=f"{N8N_PUBLIC}/webhook/{WEBHOOK_CHAT}/chat",
        store=STORE_PUBLIC,
    )


# ------------------------------------------------------------------ actions
def call_n8n_webhook(path, payload=None, timeout=15):
    try:
        r = requests.post(f"{N8N_INTERNAL}/webhook/{path}", json=payload or {}, timeout=timeout)
    except requests.RequestException:
        return jsonify(error="n8n is not reachable. Check that the n8n container is running."), 502
    if r.status_code == 404:
        return jsonify(error="The workflow isn't switched on in n8n. Open n8n and publish it."), 502
    if r.status_code >= 400:
        return jsonify(error=f"n8n returned an error ({r.status_code})."), 502
    return jsonify(ok=True)


@app.post("/api/run-scraper")
def run_scraper():
    return call_n8n_webhook(WEBHOOK_SCRAPER)


@app.post("/api/run-report")
def run_report():
    return call_n8n_webhook(WEBHOOK_REPORT)


@app.post("/api/chat")
def chat():
    body = request.get_json(force=True)
    message = str(body.get("message", "")).strip()[:1000]
    session = re.sub(r"[^a-zA-Z0-9-]", "", str(body.get("sessionId", "dashboard")))[:64] or "dashboard"
    if not message:
        return jsonify(error="Type a question first."), 400
    try:
        r = requests.post(f"{N8N_INTERNAL}/webhook/{WEBHOOK_CHAT}/chat", timeout=180,
                          json={"action": "sendMessage", "sessionId": session, "chatInput": message})
    except requests.Timeout:
        return jsonify(error="The AI took too long to answer. Gemini may be busy; try again in a minute."), 504
    except requests.RequestException:
        return jsonify(error="n8n is not reachable. Check that the n8n container is running."), 502
    if r.status_code == 404:
        return jsonify(error="The chat workflow isn't switched on in n8n."), 502
    try:
        data = r.json()
    except ValueError:
        return jsonify(error="The chat workflow returned an unexpected answer."), 502
    if isinstance(data, list):
        data = data[0] if data else {}
    answer = data.get("output") or data.get("text") or data.get("message")
    if r.status_code >= 400 or not answer:
        return jsonify(error="The AI could not answer. Gemini may be busy; try again in a minute."), 502
    return jsonify(answer=answer)


@app.post("/api/store/price")
def set_store_price():
    body = request.get_json(force=True)
    payload = {"store": body.get("store"), "slug": body.get("slug")}
    if body.get("price") is not None:
        try:
            price = int(float(body["price"]))
        except (TypeError, ValueError):
            return jsonify(error="Enter the price as a number."), 400
        if not 1 <= price <= 10_000_000:
            return jsonify(error="Enter a price between 1 and 1,00,00,000."), 400
        payload["price"] = price
    if body.get("in_stock") is not None:
        payload["in_stock"] = bool(body["in_stock"])
    try:
        r = requests.post(f"{STORE_INTERNAL}/api/price", json=payload, timeout=5)
    except requests.RequestException:
        return jsonify(error="The demo stores are not reachable."), 502
    return (jsonify(r.json()), r.status_code)


@app.post("/api/store/<action>")
def store_action(action):
    if action not in ("shuffle", "reset"):
        return jsonify(error="Unknown action."), 404
    try:
        requests.post(f"{STORE_INTERNAL}/admin/{action}", timeout=5, allow_redirects=False)
    except requests.RequestException:
        return jsonify(error="The demo stores are not reachable."), 502
    return jsonify(ok=True)


threading.Thread(target=ensure_schema, daemon=True).start()

if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.environ.get("PORT", 8080)))
