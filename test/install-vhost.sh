#!/usr/bin/env bash
# Test rollbacku deploy/install-vhost.sh bez servera: nginx aj reload sú atrapy
# v dočasnom priečinku. Atrapa `nginx -t` zlyhá, ak niektorý zapnutý vhost obsahuje BROKEN.
# Spustenie: bash test/install-vhost.sh
set -uo pipefail
cd "$(dirname "$0")/.."
SCRIPT=$PWD/deploy/install-vhost.sh
DOMAIN=weather.example.test
fails=0

setup() {
    T=$(mktemp -d)
    mkdir -p "$T/nginx/sites-available" "$T/nginx/sites-enabled" "$T/le/$DOMAIN" "$T/bin"
    touch "$T/le/$DOMAIN/fullchain.pem"
    cat > "$T/bin/nginx" <<NG
#!/usr/bin/env bash
! grep -qs BROKEN "$T"/nginx/sites-enabled/*
NG
    chmod +x "$T/bin/nginx"
    AVAIL=$T/nginx/sites-available/$DOMAIN
    ENABLED=$T/nginx/sites-enabled/$DOMAIN
}

run() { # run <obsah nového conf>
    printf '%s\n' "$1" > "$T/new.conf"
    NGINX_DIR=$T/nginx LE_DIR=$T/le NGINX=$T/bin/nginx RELOAD="touch $T/reloaded" \
        bash "$SCRIPT" "$DOMAIN" "$T/new.conf" > "$T/out" 2>&1
}

check() { # check <popis> <podmienka...>
    local name=$1; shift
    if "$@"; then echo "ok   $name"; else echo "FAIL $name"; sed 's/^/     /' "$T/out"; fails=$((fails + 1)); fi
}

echo "# prvé nasadenie, chybná konfigurácia"
setup
run 'server { BROKEN }'; rc=$?
check 'skončí chybou' test $rc -ne 0
check 'súbor v sites-available zmizol' test ! -e "$AVAIL"
check 'odkaz v sites-enabled zmizol' test ! -L "$ENABLED"
check 'nginx sa nereloadol' test ! -e "$T/reloaded"
check 'nginx -t po rollbacku prejde' "$T/bin/nginx" -t
rm -rf "$T"

echo "# existujúci vhost, chybná konfigurácia"
setup
echo 'server { ok }' > "$AVAIL"; ln -s "$AVAIL" "$ENABLED"
run 'server { BROKEN }'; rc=$?
check 'skončí chybou' test $rc -ne 0
check 'pôvodný obsah vrátený' grep -qx 'server { ok }' "$AVAIL"
check 'odkaz ostal na pôvodnom mieste' test "$(readlink "$ENABLED")" = "$AVAIL"
check 'nginx sa nereloadol' test ! -e "$T/reloaded"
rm -rf "$T"

echo "# prvé nasadenie, dobrá konfigurácia"
setup
run 'server { ok }'; rc=$?
check 'prejde' test $rc -eq 0
check 'súbor nainštalovaný' grep -qx 'server { ok }' "$AVAIL"
check 'odkaz vytvorený' test "$(readlink "$ENABLED")" = "$AVAIL"
check 'nginx reloadnutý' test -e "$T/reloaded"
rm -f "$T/reloaded"
run 'server { ok }'; rc=$?
check 'opakovanie bez zmeny nereloaduje' test $rc -eq 0 -a ! -e "$T/reloaded"
rm -rf "$T"

echo "# chýba certifikát"
setup
rm "$T/le/$DOMAIN/fullchain.pem"
run 'server { ok }'; rc=$?
check 'skončí chybou' test $rc -ne 0
check 'nič nevytvorí' test ! -e "$AVAIL" -a ! -L "$ENABLED"
rm -rf "$T"

[ $fails -eq 0 ] && echo "všetko prešlo" || { echo "$fails zlyhalo"; exit 1; }
