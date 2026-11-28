# Demo helper: makes competitors change prices so the next scraper run creates alerts.
# Usage (PowerShell, from the project folder):  .\scripts\simulate-price-drop.ps1
# If PowerShell blocks the script, run once:      Set-ExecutionPolicy -Scope CurrentUser RemoteSigned

$api = "http://localhost:5000/api/price"

function Set-CompetitorPrice($store, $slug, $price, $inStock = $true) {
    $body = @{ store = $store; slug = $slug; price = $price; in_stock = $inStock } | ConvertTo-Json
    $r = Invoke-RestMethod -Method Post -Uri $api -ContentType "application/json" -Body $body
    Write-Host ("{0,-12} {1,-15} -> Rs {2}  (in stock: {3})" -f $r.store, $r.slug, $r.price, $r.in_stock)
}

Set-CompetitorPrice "gadgetkart"  "earbuds-pro"   2099          # 12% price drop
Set-CompetitorPrice "techbazaar"  "smartwatch-s2" 3199          # 11% price drop
Set-CompetitorPrice "electromart" "charger-65w"   1899 $true    # back in stock

Write-Host "`nDone. Now run 'PriceWatch 01 - Daily Price Scraper' in n8n (http://localhost:5678)."
