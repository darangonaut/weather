#!/usr/bin/env bash
# Nasadenie weather.markuska.cz. web/ je statika bez frameworku, php/ je endpoint pre Gemini.
#   web/ → bin/build.mjs (odkazy na assety dostanú ?v=<hash obsahu>) → /var/www/weather/site
#   php/ → /var/www/weather/api    (php-fpm pool „weather“, /api/commentary)
#   deploy/nginx-weather.markuska.cz.conf → /etc/nginx/sites-available/ (nginx -t + reload)
# Server a kľúč berie z .deploy.env (nie je v gite), napr.:
#   HOST=user@server
#   KEY=~/.ssh/kluc
set -euo pipefail
cd "$(dirname "$0")"

[ -f .deploy.env ] && source .deploy.env
: "${HOST:?Chýba HOST — nastav ho v .deploy.env}"
: "${KEY:?Chýba KEY — nastav ho v .deploy.env}"
BASE=/var/www/weather
DOMAIN=weather.markuska.cz
URL="https://$DOMAIN"
SSH=(ssh -i "$KEY" "$HOST")

for f in web/*.js bin/*.mjs; do node --check "$f"; done
for f in php/*.php; do php -l "$f" >/dev/null; done

# Build do dočasného priečinka — repo ostáva čisté, web/ funguje lokálne bez buildu.
BUILD=$(mktemp -d)
trap 'rm -rf "$BUILD"' EXIT
node bin/build.mjs "$BUILD/site"

echo "→ rsync na server"
rsync -az --delete -e "ssh -i $KEY" "$BUILD/site/" "$HOST:/tmp/weather-site/"
rsync -az --delete -e "ssh -i $KEY" php/ "$HOST:/tmp/weather-api/"
rsync -az -e "ssh -i $KEY" "deploy/nginx-$DOMAIN.conf" "$HOST:/tmp/weather-nginx.conf"

echo "→ nasadenie do $BASE"
"${SSH[@]}" "set -e
  sudo mkdir -p $BASE/site $BASE/api
  sudo rsync -a --delete --chown=weather:weather --chmod=D755,F644 /tmp/weather-site/ $BASE/site/
  sudo rsync -a --delete --chown=weather:weather --chmod=D755,F644 /tmp/weather-api/ $BASE/api/
  rm -rf /tmp/weather-site /tmp/weather-api
"

echo "→ nginx vhost"
"${SSH[@]}" "set -e
  AVAIL=/etc/nginx/sites-available/$DOMAIN
  sudo test -f /etc/letsencrypt/live/$DOMAIN/fullchain.pem || { echo 'Chýba certifikát /etc/letsencrypt/live/$DOMAIN — vhost nemením'; exit 1; }
  if sudo cmp -s /tmp/weather-nginx.conf \$AVAIL; then
    echo '   bez zmeny'
  else
    sudo diff -u \$AVAIL /tmp/weather-nginx.conf || true
    sudo rm -f /tmp/weather-nginx.conf.bak
    sudo cp -p \$AVAIL /tmp/weather-nginx.conf.bak 2>/dev/null || true
    sudo install -o root -g root -m 644 /tmp/weather-nginx.conf \$AVAIL
    sudo ln -sf \$AVAIL /etc/nginx/sites-enabled/$DOMAIN
    if ! sudo nginx -t; then
      echo 'nginx -t zlyhal — vraciam pôvodný vhost'
      [ -f /tmp/weather-nginx.conf.bak ] && sudo install -o root -g root -m 644 /tmp/weather-nginx.conf.bak \$AVAIL
      exit 1
    fi
    sudo systemctl reload nginx
    sudo rm -f /tmp/weather-nginx.conf.bak
  fi
  rm -f /tmp/weather-nginx.conf
"

echo "→ smoke test"
code=$(curl -s -o /dev/null -w '%{http_code}' "$URL/")
[ "$code" = 200 ] || { echo "/ vrátil $code"; exit 1; }

# Cudzí pôvod nesmie míňať Gemini kredit (a táto požiadavka Gemini ani nezavolá).
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$URL/api/commentary" \
    -H 'Origin: https://example.com' -H 'Content-Type: application/json' --data '{}')
[ "$code" = 403 ] || { echo "/api/commentary z cudzieho pôvodu vrátil $code (čakám 403)"; exit 1; }

# Nasadené index.html odkazuje na assety s hashom; tie existujú a všade sú bezpečnostné hlavičky.
index=$(curl -s "$URL/")
css=$(grep -o '/app\.css?v=[0-9a-f]\{8\}' <<<"$index" | sed -n 1p || true)
[ -n "$css" ] || { echo "index.html nemá app.css s hashom"; exit 1; }
for path in / "$css" /sw.js; do
    headers=$(curl -sS -D - -o /dev/null "$URL$path")
    code=$(awk 'NR==1{print $2}' <<<"$headers")
    [ "$code" = 200 ] || { echo "$path vrátil $code"; exit 1; }
    for h in Strict-Transport-Security Content-Security-Policy X-Content-Type-Options X-Frame-Options Referrer-Policy; do
        grep -qi "^$h:" <<<"$headers" || { echo "$path: chýba hlavička $h"; exit 1; }
    done
done
echo "✓ $URL (index 200, cudzí pôvod 403, bezpečnostné hlavičky, $css)"
