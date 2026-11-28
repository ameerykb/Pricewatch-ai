-- Our fictional brand "VoltEdge" and its 5 products
INSERT INTO our_products (sku, name, our_price, min_price) VALUES
 ('earbuds-pro',   'VoltEdge Wireless Earbuds Pro (ANC)', 2499, 2099),
 ('powerbank-20k', 'VoltEdge 20000mAh Power Bank 22.5W',  1599, 1299),
 ('charger-65w',   'VoltEdge 65W GaN USB-C Charger',      1899, 1499),
 ('smartwatch-s2', 'VoltEdge Smartwatch S2 AMOLED',       3499, 2899),
 ('speaker-mini',  'VoltEdge Mini Bluetooth Speaker 10W', 1299,  999);

-- 3 demo competitors x 5 products. Each store uses a different HTML layout.
-- The demo store runs inside Docker at http://demo-store:5000
INSERT INTO competitor_listings (product_id, competitor, url, price_selector, price_attribute, stock_selector)
SELECT p.id, c.competitor,
       'http://demo-store:5000/' || c.path || '/product/' || p.sku,
       c.price_selector, c.price_attribute, c.stock_selector
FROM our_products p
CROSS JOIN (VALUES
  ('GadgetKart',  'gadgetkart',  'span.price',             NULL,        'div.stock'),
  ('TechBazaar',  'techbazaar',  'p.amount',               'data-price','#availability'),
  ('ElectroMart', 'electromart', 'meta[itemprop="price"]', 'content',   'p.avail')
) AS c(competitor, path, price_selector, price_attribute, stock_selector);
