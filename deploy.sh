#!/usr/bin/env bash
# Nasadenie weather.markuska.cz. Nič sa nebuilduje: web/ je hotová statika, php/ je endpoint pre Gemini.
#   web/ → /var/www/weather/site   (nginx root)
#   php/ → /var/www/weather/api    (php-fpm pool „weather“, /api/commentary)
# Server a kľúč berie z .deploy.env (nie je v gite), napr.:
#   HOST=user@server
#   KEY=~/.ssh/kluc
set -euo pipefail
cd "$(dirname "$0")"

[ -f .deploy.env ] && source .deploy.env
: "${HOST:?Chýba HOST — nastav ho v .deploy.env}"
: "${KEY:?Chýba KEY — nastav ho v .deploy.env}"
BASE=/var/www/weather
SSH=(ssh -i "$KEY" "$HOST")

for f in web/*.js; do node --check "$f"; done
for f in php/*.php; do php -l "$f" >/dev/null; done

echo "→ rsync na server"
rsync -az --delete -e "ssh -i $KEY" web/ "$HOST:/tmp/weather-site/"
rsync -az --delete -e "ssh -i $KEY" php/ "$HOST:/tmp/weather-api/"

echo "→ nasadenie do $BASE"
"${SSH[@]}" "set -e
  sudo mkdir -p $BASE/site $BASE/api
  sudo rsync -a --delete --chown=weather:weather --chmod=D755,F644 /tmp/weather-site/ $BASE/site/
  sudo rsync -a --delete --chown=weather:weather --chmod=D755,F644 /tmp/weather-api/ $BASE/api/
  rm -rf /tmp/weather-site /tmp/weather-api
"

code=$(curl -s -o /dev/null -w '%{http_code}' https://weather.markuska.cz/)
echo "✓ https://weather.markuska.cz → $code"
[ "$code" = 200 ]
