-- PriceWatch AI - application schema (database: pricewatch)

-- Our own products (the brand we are protecting)
CREATE TABLE our_products (
    id           SERIAL PRIMARY KEY,
    sku          TEXT UNIQUE NOT NULL,
    name         TEXT NOT NULL,
    our_price    NUMERIC(10,2) NOT NULL,
    min_price    NUMERIC(10,2) NOT NULL,          -- never recommend going below this (margin floor)
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Where each product is sold by competitors, and how to scrape it
CREATE TABLE competitor_listings (
    id              SERIAL PRIMARY KEY,
    product_id      INT NOT NULL REFERENCES our_products(id) ON DELETE CASCADE,
    competitor      TEXT NOT NULL,
    url             TEXT NOT NULL UNIQUE,
    price_selector  TEXT NOT NULL,                 -- CSS selector for the price
    price_attribute TEXT,                          -- optional: read an attribute (e.g. content) instead of text
    stock_selector  TEXT,                          -- CSS selector for the stock label
    out_of_stock_keywords TEXT NOT NULL DEFAULT 'out of stock,sold out,unavailable',
    active          BOOLEAN NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Every scrape result
CREATE TABLE price_history (
    id            BIGSERIAL PRIMARY KEY,
    listing_id    INT NOT NULL REFERENCES competitor_listings(id) ON DELETE CASCADE,
    price         NUMERIC(10,2) NOT NULL,
    in_stock      BOOLEAN NOT NULL,
    extracted_by  TEXT NOT NULL DEFAULT 'css',    -- 'css' or 'ai' (AI fallback when selector breaks)
    scraped_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_price_history_listing_time ON price_history (listing_id, scraped_at DESC);

-- Significant changes + the AI recommendation + the human decision
CREATE TABLE price_alerts (
    id                 BIGSERIAL PRIMARY KEY,
    listing_id         INT NOT NULL REFERENCES competitor_listings(id) ON DELETE CASCADE,
    alert_type         TEXT NOT NULL,              -- price_drop | price_increase | out_of_stock | back_in_stock
    old_price          NUMERIC(10,2),
    new_price          NUMERIC(10,2),
    change_pct         NUMERIC(6,2),
    ai_summary         TEXT,
    ai_action          TEXT,                       -- match | undercut | hold | raise
    recommended_price  NUMERIC(10,2),
    status             TEXT NOT NULL DEFAULT 'pending',  -- pending | approved | ignored | info
    decided_at         TIMESTAMPTZ,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Audit log of changes to our own prices
CREATE TABLE our_price_changes (
    id          BIGSERIAL PRIMARY KEY,
    product_id  INT NOT NULL REFERENCES our_products(id) ON DELETE CASCADE,
    old_price   NUMERIC(10,2) NOT NULL,
    new_price   NUMERIC(10,2) NOT NULL,
    alert_id    BIGINT REFERENCES price_alerts(id),
    changed_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Scrape failures (site down, selector broken and AI fallback failed, ...)
CREATE TABLE scrape_errors (
    id          BIGSERIAL PRIMARY KEY,
    listing_id  INT REFERENCES competitor_listings(id) ON DELETE CASCADE,
    error       TEXT NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Handy view: latest known price for every listing, next to our price
CREATE VIEW latest_prices AS
SELECT DISTINCT ON (l.id)
    l.id            AS listing_id,
    p.sku,
    p.name          AS product,
    p.our_price,
    l.competitor,
    h.price         AS competitor_price,
    h.in_stock,
    ROUND((h.price - p.our_price) / p.our_price * 100, 1) AS diff_vs_ours_pct,
    h.scraped_at
FROM competitor_listings l
JOIN our_products p ON p.id = l.product_id
LEFT JOIN price_history h ON h.listing_id = l.id
WHERE l.active
ORDER BY l.id, h.scraped_at DESC NULLS LAST;

-- Weekly AI market reports (shown in the dashboard)
CREATE TABLE ai_reports (
    id          BIGSERIAL PRIMARY KEY,
    period      TEXT NOT NULL,
    body        TEXT NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
