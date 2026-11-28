<div align="center">

# 📈 PriceWatch AI

### Competitor price intelligence with AI agents and human approval

<p>
  <img src="https://img.shields.io/badge/n8n-Workflow%20Automation-EA4B71?style=for-the-badge&logo=n8n&logoColor=white" alt="n8n">
  <img src="https://img.shields.io/badge/Google%20Gemini-AI%20Analyst-8E75B2?style=for-the-badge&logo=googlegemini&logoColor=white" alt="Google Gemini">
  <img src="https://img.shields.io/badge/Slack-Human%20Approval-4A154B?style=for-the-badge&logo=slack&logoColor=white" alt="Slack">
</p>
<p>
  <img src="https://img.shields.io/badge/PostgreSQL-17-4169E1?style=for-the-badge&logo=postgresql&logoColor=white" alt="PostgreSQL">
  <img src="https://img.shields.io/badge/Docker-Compose-2496ED?style=for-the-badge&logo=docker&logoColor=white" alt="Docker">
  <img src="https://img.shields.io/badge/Python-Flask-3776AB?style=for-the-badge&logo=python&logoColor=white" alt="Python Flask">
  <img src="https://img.shields.io/badge/JavaScript-Dashboard-F7DF1E?style=for-the-badge&logo=javascript&logoColor=black" alt="JavaScript">
</p>
<p>
  <img src="https://img.shields.io/badge/AI%20Agent-SQL%20Tool%20Calling-0EA5E9?style=flat-square" alt="AI Agent">
  <img src="https://img.shields.io/badge/Human--in--the--loop-Approve%20%2F%20Ignore-16A34A?style=flat-square" alt="Human in the loop">
  <img src="https://img.shields.io/badge/Guard%20Rails-Minimum%20Price-F97316?style=flat-square" alt="Guard rails">
  <img src="https://img.shields.io/badge/Self--hosted-100%25%20Free%20Stack-6366F1?style=flat-square" alt="Self-hosted">
</p>

**[Features](#what-it-does)** &nbsp;•&nbsp; **[Screenshots](#screenshots)** &nbsp;•&nbsp; **[Architecture](#architecture)** &nbsp;•&nbsp; **[Quick start](#quick-start)** &nbsp;•&nbsp; **[Design decisions](#design-decisions)**

<br>

<img src="docs/images/dashboard-overview.png" alt="PriceWatch Control Center: market position per product" width="100%">

</div>

<br>

An AI automation system, built with **n8n**, that tracks competitor prices every day. When a competitor makes a significant move, **Gemini** analyses it and recommends a pricing response. A human approves or ignores that recommendation in **Slack** before anything changes. The system also writes a weekly market report and includes a chat agent that answers pricing questions by querying the database.

> Built as a portfolio project. The scenario is a fictional Indian D2C electronics brand ("VoltEdge") competing with three fictional online stores. The demo stores are included, so the whole system runs on your own machine.

---

## The problem

Online sellers lose sales when a competitor drops a price and nobody notices for days. Checking competitor sites by hand doesn't scale, and changing prices automatically without a human in the loop is risky.

## What it does

| | Feature | How |
|---|---|---|
| 🕷️ | **Daily scraping** of competitor product pages | n8n HTTP Request + HTML (CSS selectors stored per listing in Postgres), 1 request/sec |
| 🤖 | **AI fallback scraper**: if a site changes its layout and the CSS selector breaks, Gemini reads the page text and extracts the price | LLM chain + structured output parser |
| 📉 | **Change detection**: price drops/increases above a threshold, out-of-stock, back-in-stock | Code node + price history in PostgreSQL |
| 🧠 | **AI pricing analyst**: looks at the whole market for that product and recommends *match / undercut / hold / raise* | Gemini + JSON schema output |
| 🛡️ | **Business guard rails**: AI suggestions can never go below the product's minimum (margin) price | Code node |
| ✅ | **Human-in-the-loop approval** in Slack (Approve / Ignore buttons); the workflow pauses until someone decides | Slack *Send and Wait* |
| 📊 | **Weekly AI market report** posted to Slack (and optionally emailed) | Scheduled workflow + Gemini |
| 💬 | **Chat agent**: "Which competitor is cheapest for the smartwatch?" The agent writes SQL and answers from real data | n8n AI Agent + Postgres tool + memory |
| 🔒 | The agent's database user is **read-only**, so the LLM can never modify data | Separate Postgres role |
| 🚨 | **Error handling**: failed scrapes and crashed workflows are reported in Slack | Error workflow + error logging table |
| 🖥️ | **Control Center dashboard**: market position per product, competitor store controls, alert history, AI chat and reports in one page, with links into Slack and n8n | Flask + PostgreSQL + vanilla JS, n8n webhooks |

## Screenshots

**Human approval in Slack.** Gemini recommends a price; nothing changes until someone clicks Approve.

![Slack alert with AI recommendation, Approve / Ignore buttons and confirmation](docs/images/slack-approval.png)

**n8n: daily price scraper** (CSS extraction, AI fallback for broken selectors, change detection)

![n8n workflow: daily price scraper](docs/images/n8n-scraper-workflow.png)

**n8n: AI price alert and approval** (market snapshot, Gemini analyst, business rules, Slack send-and-wait)

![n8n workflow: AI price alert and approval](docs/images/n8n-alert-workflow.png)

| Alerts and decisions | Ask AI (SQL agent, read-only) |
|---|---|
| ![Alerts page](docs/images/dashboard-alerts.png) | ![Ask AI chat](docs/images/dashboard-ask-ai.png) |
| **Competitor stores (demo controls)** | **Weekly AI market report** |
| ![Competitor stores](docs/images/dashboard-stores.png) | ![Weekly report](docs/images/dashboard-report.png) |

## Architecture

```mermaid
flowchart LR
    subgraph Docker
        DS[Demo competitor stores<br/>Flask]
        subgraph n8n
            W1[01 Daily Scraper]
            W2[02 AI Alert + Approval]
            W3[03 Weekly Report]
            W4[04 Chat Agent]
            W6[06 Error Handler]
        end
        PG[(PostgreSQL<br/>prices, alerts, history)]
        DB2[Control Center<br/>dashboard]
    end
    GEM[Gemini API]
    SL[Slack]

    W1 -- HTTP scrape --> DS
    W1 -- save prices --> PG
    W1 -- broken selector --> GEM
    W1 -- significant change --> W2
    W2 -- recommend price --> GEM
    W2 -- Approve / Ignore --> SL
    W2 -- update our price --> PG
    W3 -- 7-day stats --> PG
    W3 -- write report --> GEM
    W3 --> SL
    W4 -- read-only SQL --> PG
    W4 --> GEM
    W6 --> SL
    DB2 -- read --> PG
    DB2 -- run scraper / report / chat --> n8n
    DB2 -- change demo prices --> DS
```

### Workflows

| File | What it does |
|---|---|
| `01_daily_price_scraper.json` | Schedule (8 AM) → load listings → fetch pages → extract price/stock → AI fallback → compare → save → trigger alerts |
| `02_ai_price_alert_approval.json` | Market snapshot → Gemini recommendation → guard rails → save alert → Slack approval → update price + audit log |
| `03_weekly_ai_report.json` | Monday 9 AM → weekly stats SQL → Gemini report → Slack (+ optional email) |
| `04_chat_agent_web.json` | Chat UI → AI Agent with Postgres tool (read-only) + conversation memory |
| `05_slack_chat_bot.json` | Same agent, answering @mentions in Slack (optional, needs a public URL) |
| `06_error_handler.json` | Posts any workflow failure to Slack |

### Database

`our_products` · `competitor_listings` (URL + CSS selectors per site) · `price_history` · `price_alerts` (AI recommendation + human decision) · `our_price_changes` (audit log) · `scrape_errors` · view `latest_prices`

## Tech stack

**n8n** (self-hosted) · **Google Gemini** (LLM chains, AI Agent, structured output) · **PostgreSQL 17** · **Slack API** · **Docker Compose** · **Python / Flask** (dashboard + demo stores) · JavaScript (dashboard, n8n Code nodes) · SQL

## Quick start

You need **Docker Desktop**, a free **Gemini API key** and a free **Slack workspace**.
Full step-by-step guide: **[docs/SETUP.md](docs/SETUP.md)**

```bash
cp .env.example .env        # then fill in GEMINI_API_KEY, SLACK_BOT_TOKEN, passwords
docker compose up -d --build
```

| Open | URL |
|---|---|
| **Control Center (start here)** | http://localhost:8080 |
| n8n editor | http://localhost:5678 |
| Demo competitor stores | http://localhost:5000 |
| Change competitor prices (demo admin) | http://localhost:5000/admin |
| Chat with the agent | http://localhost:5678/webhook/pricewatch-chat/chat |

On the first start, the `n8n-init` container automatically creates all credentials from `.env`, imports the six workflows and activates them.

## Demo in 2 minutes

1. Open the **Control Center** at http://localhost:8080 and click **Run price check**. The first run saves today's prices as the baseline.
2. In **Competitor stores**, change TechBazaar's earbuds from 2499 to **2199**, then click **Run price check** again.
3. Slack shows a price-drop alert with Gemini's recommendation and **Approve / Ignore** buttons (the dashboard shows it under **Alerts** as *Waiting*).
4. Click **Approve** in Slack. Our price is updated, Slack confirms, and the dashboard shows *Approved* and the new price on the market-position view.
5. In **Ask AI**, ask: *"Which competitor is cheapest for the earbuds right now?"*

## Design decisions

- **Selectors live in the database, not in the workflow.** You add a new competitor by inserting a row, without editing the workflow.
- **AI is the fallback, not the default.** CSS extraction is free, fast and predictable. Gemini is only used when it breaks, which keeps cost and latency low.
- **The AI recommends and a human decides.** Price changes need an explicit Slack approval, and code-level guard rails enforce the minimum price whatever the model says.
- **Code does the maths, the AI does the words.** The weekly report workflow calculates every gap and checks it against the minimum price before Gemini writes, which keeps the report's numbers and recommendations correct.
- **Least privilege for the agent.** The chat agent's SQL runs as a read-only Postgres role.
- **Polite scraping.** One request per second, an identifying User-Agent, retries with backoff. Only scrape sites whose terms allow it.

## Testing

The workflows were run end to end against n8n 2.49 and PostgreSQL. Tests covered baseline scraping across three different HTML layouts, price-drop and back-in-stock alerts, the AI fallback on a broken selector, logging a dead (404) page, Slack approval and ignore (price update + audit log), the weekly report, and the chat agent's tool calls on the read-only role.

## Responsible scraping

The included demo stores exist so the project can be run and tested safely. Before pointing it at a real website, check that site's `robots.txt` and terms of service. Many large marketplaces forbid scraping, so use an official API where one exists.

## Project structure

```
pricewatch-ai/
├── docker-compose.yml        # postgres, demo-store, n8n-init, n8n, (optional) tunnel
├── .env.example              # all settings
├── db/init/                  # schema, seed data, read-only role
├── dashboard/                # Control Center: Flask API + one-page front end (localhost:8080)
├── demo-store/               # Flask app: 3 competitor stores with different HTML layouts
├── n8n-init/init.js          # first-start setup: credentials + workflow import + publish
├── workflows/                # the 6 n8n workflows (JSON)
├── scripts/                  # demo helpers (simulate competitor price moves)
└── docs/SETUP.md             # step-by-step setup guide
```

## Author

<div align="center">

**Ameer Yakoob M T**

<a href="https://www.linkedin.com/in/ameer-yakoob-m-t-1b2194287/"><img src="https://img.shields.io/badge/LinkedIn-Connect-0A66C2?style=for-the-badge&logo=linkedin&logoColor=white" alt="LinkedIn"></a>
<a href="https://ameeryakoob.netlify.app"><img src="https://img.shields.io/badge/Portfolio-Visit-00C7B7?style=for-the-badge&logo=netlify&logoColor=white" alt="Portfolio"></a>
<a href="https://github.com/ameerykb"><img src="https://img.shields.io/badge/GitHub-Follow-181717?style=for-the-badge&logo=github&logoColor=white" alt="GitHub"></a>

</div>
