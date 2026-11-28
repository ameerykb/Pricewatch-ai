#!/usr/bin/env bash
# Demo helper (Mac/Linux/Git Bash): makes competitors change prices so the next scraper run creates alerts.
set -e
API=http://localhost:5000/api/price
post() { curl -s -X POST "$API" -H 'Content-Type: application/json' -d "$1"; echo; }
post '{"store":"gadgetkart","slug":"earbuds-pro","price":2099}'
post '{"store":"techbazaar","slug":"smartwatch-s2","price":3199}'
post '{"store":"electromart","slug":"charger-65w","price":1899,"in_stock":true}'
echo "Done. Now run 'PriceWatch 01 - Daily Price Scraper' in n8n (http://localhost:5678)."
