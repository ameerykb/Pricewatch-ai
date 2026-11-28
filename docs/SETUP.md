# PriceWatch AI: setup guide (Windows)

Takes about 20 minutes the first time. Everything here is free.

---

## Step 1: Install Docker Desktop

1. Download it from https://www.docker.com/products/docker-desktop/ and install it (keep the **WSL 2** option ticked).
2. Restart your PC if asked, then open Docker Desktop and wait until it says **Engine running**.
3. Check it works. In PowerShell:
   ```powershell
   docker --version
   docker compose version
   ```

## Step 2: Create the Slack bot

1. Create a free workspace at https://slack.com/get-started (skip this if you already have one).
2. In Slack, create a channel called **price-alerts**.
3. Go to https://api.slack.com/apps → **Create New App** → **From scratch**
   - App name: `PriceWatch AI`, pick your workspace → **Create App**
4. Left menu: **OAuth & Permissions** → scroll to **Bot Token Scopes** → **Add an OAuth Scope** and add:
   - `chat:write`
   - `channels:read`
   - `app_mentions:read` (only needed for the optional Slack chat bot)
5. Scroll up → **Install to Workspace** → **Allow**.
6. Copy the **Bot User OAuth Token** (starts with `xoxb-`). You'll need it in step 4.
7. In Slack, open `#price-alerts` and type: `/invite @PriceWatch AI`

> The Approve / Ignore buttons are links that open n8n in your browser, so they work on your own PC without a public URL.

## Step 3: Get a Gemini API key

1. Go to https://aistudio.google.com/apikey (sign in with Google).
2. **Create API key** and copy it.

The free tier is plenty for this project. If you ever see a `429` error, you've hit the per-minute limit, so just wait a minute.

## Step 4: Configure the project

In the project folder, copy the example settings file:

```powershell
copy .env.example .env
notepad .env
```

Fill in:

| Setting | Value |
|---|---|
| `POSTGRES_PASSWORD`, `READONLY_DB_PASSWORD` | any passwords you like |
| `N8N_ENCRYPTION_KEY` | any long random text (32+ characters). **Never change it later** |
| `GEMINI_API_KEY` | key from step 3 |
| `SLACK_BOT_TOKEN` | `xoxb-...` token from step 2 |
| `SLACK_CHANNEL` | `price-alerts` (without #) |

Save the file. **Never commit `.env` to GitHub** (it's already in `.gitignore`).

## Step 5: Start everything

```powershell
docker compose up -d --build
```

The first start downloads images, so it can take a few minutes. Then check the setup job:

```powershell
docker compose logs n8n-init
```

You should see `All 6 workflows imported.` and `PriceWatch AI is set up.`

Open **http://localhost:5678**. The first time, n8n asks you to create an owner account (local only; any email works).

## Step 6: Run the demo

The easiest way is the **Control Center** at **http://localhost:8080**: it has buttons for the price check, the competitor stores, the alerts, the AI chat and the weekly report, plus links into Slack and n8n. The steps below do the same from n8n directly.

1. Open **PriceWatch 01 - Daily Price Scraper** → click **Execute workflow**.
   - The first run only records today's prices (the baseline), so there are no alerts yet.
2. Open **http://localhost:5000/admin** and change a price. For example, set GadgetKart's earbuds to **2099**, or click **Random market shift**.
   (PowerShell shortcut: `.\scripts\simulate-price-drop.ps1`)
3. Run **PriceWatch 01** again.
4. Check `#price-alerts` in Slack. You'll get an alert with Gemini's recommendation. Click **Approve**.
5. Slack confirms the new price. You can check it in the database too (see *Looking at the data* below).
6. Weekly report: open **PriceWatch 03** → **Execute workflow**.
7. Chat agent: open **http://localhost:5678/webhook/pricewatch-chat/chat** and ask:
   - *Which competitor is cheapest for the smartwatch?*
   - *Show all alerts from this week*
   - *How does our power bank price compare with competitors?*

From now on, the scraper runs automatically every day at 8 AM and the report every Monday at 9 AM (while Docker is running).

---

## Optional: Slack chat bot (@mention the bot)

Slack needs to reach your n8n, so this needs a public URL. A free Cloudflare quick tunnel works:

```powershell
docker compose --profile tunnel up -d
docker compose logs tunnel
```

1. Copy the `https://xxxx.trycloudflare.com` URL from the logs.
2. Put it in `.env` as `WEBHOOK_URL=https://xxxx.trycloudflare.com`, then run `docker compose up -d n8n`.
3. In n8n, open **PriceWatch 05 - Slack Chat Bot** → **Publish/Activate**. Open the *Bot mentioned in Slack* node and copy its **Production URL**.
4. At https://api.slack.com/apps → your app → **Event Subscriptions** → On → paste the URL as the Request URL → under **Subscribe to bot events** add `app_mention` → Save → reinstall the app if Slack asks.
5. In Slack: `@PriceWatch AI which competitor raised prices this week?`

The quick-tunnel URL changes every time the tunnel restarts, so repeat steps 1–4 after a restart.

## Optional: weekly report by email (Gmail)

1. Turn on 2-step verification for your Google account, then create an **App password**: https://myaccount.google.com/apppasswords
2. In `.env`, set `SMTP_USER` (your Gmail address), `SMTP_PASSWORD` (the app password) and `REPORT_EMAIL_TO`.
3. Re-import the credentials (see *Changing settings later*), then in **PriceWatch 03** right-click the **Email report** node → **Activate**.

## Add a real website (optional)

Add a row to `competitor_listings` with the page URL and CSS selectors. For example, with the scraping practice site *Books to Scrape* (prices are in GBP):

```sql
-- docker compose exec postgres psql -U pricewatch_admin -d pricewatch
INSERT INTO our_products (sku, name, our_price, min_price) VALUES ('book-attic', 'A Light in the Attic', 55, 40);
INSERT INTO competitor_listings (product_id, competitor, url, price_selector, stock_selector)
SELECT id, 'BooksToScrape', 'https://books.toscrape.com/catalogue/a-light-in-the-attic_1000/index.html',
       'p.price_color', 'p.instock.availability'
FROM our_products WHERE sku = 'book-attic';
```

To find selectors on any site: right-click the price → **Inspect** → note the element's class or id. Always check the site's terms and robots.txt first.

---

## Looking at the data

```powershell
docker compose exec postgres psql -U pricewatch_admin -d pricewatch -c "SELECT * FROM latest_prices;"
docker compose exec postgres psql -U pricewatch_admin -d pricewatch -c "SELECT id, alert_type, ai_action, recommended_price, status FROM price_alerts ORDER BY id DESC;"
```

Or connect DBeaver / pgAdmin to `localhost:5432` (database `pricewatch`, user and password from `.env`).

## Changing settings later

- **API key or token changed?** Easiest: in n8n go to **Overview → Credentials**, open *Gemini API* or *Slack Bot* and paste the new value.
- **Re-import everything from the files** (this overwrites any edits you made to the workflows in n8n): set `FORCE_IMPORT=true` in `.env`, then
  ```powershell
  docker compose up -d --force-recreate n8n-init n8n
  ```
  and set `FORCE_IMPORT=false` again afterwards.

## Troubleshooting

| Problem | Fix |
|---|---|
| `n8n-init` fails | `docker compose logs n8n-init`, usually a missing value in `.env` |
| Slack error `not_in_channel` | Invite the bot: `/invite @PriceWatch AI` in `#price-alerts` |
| Slack error `invalid_auth` | Wrong token; it must be the **Bot** token (`xoxb-`) |
| Gemini `429` / quota | Free-tier rate limit: wait a minute, or run fewer items |
| Gemini "resource could not be found" | The model name is retired or not available to new accounts. Set `GEMINI_MODEL=models/gemini-flash-lite-latest` in `.env`, then `docker compose up -d` |
| Gemini "high demand" (503), or an AI step stays *running* | Google's servers are busy. Flash-Lite (the default) is the least busy model; the AI steps retry 3 times and stop after a few minutes with a Slack message. Try again later |
| Clicking Approve does nothing | The link must be opened in a normal browser on the PC running Docker |
| Start completely fresh | `docker compose down -v` (**deletes all data**) then `docker compose up -d --build` |

## Stopping

```powershell
docker compose stop      # stop (data is kept)
docker compose start     # start again
```
