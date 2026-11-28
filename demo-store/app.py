"""
Demo competitor stores for PriceWatch AI.

Three fictional online electronics stores (GadgetKart, TechBazaar, ElectroMart),
each with its own HTML layout, so the n8n scraper has to use different CSS
selectors per site - just like real competitor sites.

Prices live in data/prices.json, and you can change them from the admin page
(http://localhost:5000/admin) to trigger price alerts during a demo.

All store and product names are fictional.
"""

import json
import os
import random
import threading
from datetime import datetime, timezone

from flask import Flask, abort, jsonify, redirect, render_template_string, request, url_for

app = Flask(__name__)

DATA_DIR = os.environ.get("DATA_DIR", os.path.join(os.path.dirname(__file__), "data"))
PRICES_FILE = os.path.join(DATA_DIR, "prices.json")
_lock = threading.Lock()

STORES = {
    "gadgetkart": {"name": "GadgetKart", "color": "#e4572e"},
    "techbazaar": {"name": "TechBazaar", "color": "#2e86ab"},
    "electromart": {"name": "ElectroMart", "color": "#3bb273"},
}

PRODUCTS = {
    "earbuds-pro": "Wireless Earbuds Pro (ANC, 40h battery)",
    "powerbank-20k": "20000mAh Power Bank 22.5W Fast Charging",
    "charger-65w": "65W GaN USB-C Charger (3 ports)",
    "smartwatch-s2": "Smartwatch S2 1.8\" AMOLED, SpO2",
    "speaker-mini": "Mini Bluetooth Speaker 10W, IPX7",
}

DEFAULT_PRICES = {
    "gadgetkart": {
        "earbuds-pro": [2399, True], "powerbank-20k": [1549, True], "charger-65w": [1999, True],
        "smartwatch-s2": [3299, True], "speaker-mini": [1349, True],
    },
    "techbazaar": {
        "earbuds-pro": [2499, True], "powerbank-20k": [1499, True], "charger-65w": [1849, True],
        "smartwatch-s2": [3599, True], "speaker-mini": [1199, True],
    },
    "electromart": {
        "earbuds-pro": [2549, True], "powerbank-20k": [1649, True], "charger-65w": [1899, False],
        "smartwatch-s2": [3449, True], "speaker-mini": [1299, True],
    },
}


# ---------------------------------------------------------------- storage
def load_prices():
    with _lock:
        if not os.path.exists(PRICES_FILE):
            os.makedirs(DATA_DIR, exist_ok=True)
            with open(PRICES_FILE, "w", encoding="utf-8") as f:
                json.dump(DEFAULT_PRICES, f, indent=2)
        with open(PRICES_FILE, encoding="utf-8") as f:
            return json.load(f)


def save_prices(prices):
    with _lock:
        tmp = PRICES_FILE + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(prices, f, indent=2)
        os.replace(tmp, PRICES_FILE)


def get_listing(store, slug):
    prices = load_prices()
    if store not in STORES or slug not in PRODUCTS or slug not in prices.get(store, {}):
        abort(404)
    price, in_stock = prices[store][slug]
    return price, in_stock


def inr(amount, decimals=False):
    """Indian number format: 1,23,456"""
    s = f"{int(amount)}"
    if len(s) > 3:
        head, tail = s[:-3], s[-3:]
        parts = []
        while len(head) > 2:
            parts.insert(0, head[-2:])
            head = head[:-2]
        if head:
            parts.insert(0, head)
        s = ",".join(parts) + "," + tail
    return s + (".00" if decimals else "")


# ---------------------------------------------------------------- layouts
# Each store renders the same data with different markup on purpose.

BASE = """<!doctype html><html><head><meta charset="utf-8"><title>{{ title }}</title>
<style>body{font-family:system-ui,Arial;margin:0;background:#f6f6f6}
header{background:{{ color }};color:#fff;padding:14px 24px;font-size:22px;font-weight:700}
main{max-width:860px;margin:24px auto;background:#fff;padding:24px;border-radius:8px}
a{color:{{ color }}} table{border-collapse:collapse;width:100%} td,th{border-bottom:1px solid #ddd;padding:8px;text-align:left}
.note{color:#888;font-size:12px;margin-top:30px}</style></head>
<body><header>{{ store_name }}</header><main>{{ body|safe }}
<p class="note">Demo store for PriceWatch AI - fictional products and prices.</p></main></body></html>"""

GADGETKART_PDP = """
<div class="product-page">
  <h1 class="product-title">{{ name }}</h1>
  <div class="price-box"><span class="price">&#8377;{{ price }}</span> <small>incl. GST</small></div>
  <div class="stock {{ 'in' if in_stock else 'out' }}">{{ 'In stock' if in_stock else 'Out of stock' }}</div>
  <button>Add to cart</button>
</div>"""

TECHBAZAAR_PDP = """
<section class="pdp">
  <h2 id="productName">{{ name }}</h2>
  <p class="amount" data-price="{{ raw_price }}">Rs. {{ price_dec }}</p>
  <p>Availability: <span id="availability">{{ 'Available' if in_stock else 'Sold out' }}</span></p>
</section>"""

ELECTROMART_PDP = """
<article itemscope itemtype="https://schema.org/Product">
  <h1 itemprop="name">{{ name }}</h1>
  <div itemprop="offers" itemscope itemtype="https://schema.org/Offer">
    <meta itemprop="price" content="{{ raw_price }}"><meta itemprop="priceCurrency" content="INR">
    <p>Deal price: <strong class="offer-price">&#8377; {{ price }}</strong></p>
    <p class="avail">{{ 'In Stock' if in_stock else 'Out of Stock' }}</p>
  </div>
</article>"""

LAYOUTS = {"gadgetkart": GADGETKART_PDP, "techbazaar": TECHBAZAAR_PDP, "electromart": ELECTROMART_PDP}


def page(store, title, body):
    s = STORES[store] if store in STORES else {"name": "PriceWatch Demo Stores", "color": "#444"}
    return render_template_string(BASE, title=title, color=s["color"], store_name=s["name"], body=body)


# ---------------------------------------------------------------- routes
@app.route("/")
def index():
    body = "<h1>Demo competitor stores</h1><ul>" + "".join(
        f'<li><a href="/{k}/">{v["name"]}</a></li>' for k, v in STORES.items()
    ) + '</ul><p><a href="/admin">Admin: change prices</a></p>'
    return page(None, "Demo stores", body)


@app.route("/<store>/")
def store_home(store):
    if store not in STORES:
        abort(404)
    prices = load_prices()[store]
    rows = "".join(
        f'<tr><td><a href="/{store}/product/{slug}">{PRODUCTS[slug]}</a></td>'
        f"<td>&#8377;{inr(p)}</td><td>{'In stock' if s else 'Out of stock'}</td></tr>"
        for slug, (p, s) in prices.items()
    )
    return page(store, STORES[store]["name"], f"<table><tr><th>Product</th><th>Price</th><th>Stock</th></tr>{rows}</table>")


@app.route("/<store>/product/<slug>")
def product(store, slug):
    price, in_stock = get_listing(store, slug)
    body = render_template_string(
        LAYOUTS[store], name=PRODUCTS[slug], price=inr(price), price_dec=inr(price, True),
        raw_price=price, in_stock=in_stock,
    )
    return page(store, PRODUCTS[slug], body)


@app.route("/admin", methods=["GET"])
def admin():
    prices = load_prices()
    rows = ""
    for store, items in prices.items():
        for slug, (p, s) in items.items():
            rows += f"""<tr><td>{STORES[store]['name']}</td><td><a href="/{store}/product/{slug}">{PRODUCTS[slug]}</a></td>
            <td><form method="post" action="/admin/set" style="display:flex;gap:6px">
            <input type="hidden" name="store" value="{store}"><input type="hidden" name="slug" value="{slug}">
            <input name="price" type="number" value="{p}" style="width:90px">
            <select name="in_stock"><option value="1" {'selected' if s else ''}>In stock</option>
            <option value="0" {'' if s else 'selected'}>Out of stock</option></select>
            <button>Save</button></form></td></tr>"""
    body = f"""<h1>Admin: competitor prices</h1>
    <p>Change a price here, then run the <b>Daily Price Scraper</b> workflow in n8n to trigger an alert.</p>
    <form method="post" action="/admin/shuffle" style="display:inline"><button>Random market shift</button></form>
    <form method="post" action="/admin/reset" style="display:inline"><button>Reset to defaults</button></form>
    <table><tr><th>Store</th><th>Product</th><th>Price / stock</th></tr>{rows}</table>"""
    return page(None, "Admin", body)


@app.post("/admin/set")
def admin_set():
    store, slug = request.form["store"], request.form["slug"]
    prices = load_prices()
    if store not in prices or slug not in prices[store]:
        abort(404)
    prices[store][slug] = [int(float(request.form["price"])), request.form.get("in_stock", "1") == "1"]
    save_prices(prices)
    return redirect(url_for("admin"))


@app.post("/admin/shuffle")
def admin_shuffle():
    """Randomly move 2-4 prices by -15%..+8% and maybe flip one stock status."""
    prices = load_prices()
    keys = [(s, p) for s in prices for p in prices[s]]
    for store, slug in random.sample(keys, random.randint(2, 4)):
        old = prices[store][slug][0]
        new = int(round(old * (1 + random.uniform(-0.15, 0.08)) / 10.0) * 10 - 1)
        prices[store][slug][0] = max(new, 99)
    if random.random() < 0.4:
        store, slug = random.choice(keys)
        prices[store][slug][1] = not prices[store][slug][1]
    save_prices(prices)
    return redirect(url_for("admin"))


@app.post("/admin/reset")
def admin_reset():
    save_prices(DEFAULT_PRICES)
    return redirect(url_for("admin"))


# JSON API (handy for scripts and tests)
@app.get("/api/prices")
def api_prices():
    return jsonify(load_prices())


@app.post("/api/price")
def api_set_price():
    data = request.get_json(force=True)
    prices = load_prices()
    store, slug = data["store"], data["slug"]
    if store not in prices or slug not in prices[store]:
        return jsonify(error="unknown store/product"), 404
    if "price" in data:
        prices[store][slug][0] = int(data["price"])
    if "in_stock" in data:
        prices[store][slug][1] = bool(data["in_stock"])
    save_prices(prices)
    return jsonify(ok=True, store=store, slug=slug, price=prices[store][slug][0],
                   in_stock=prices[store][slug][1], at=datetime.now(timezone.utc).isoformat())


@app.get("/health")
def health():
    return "ok"


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.environ.get("PORT", 5000)))
