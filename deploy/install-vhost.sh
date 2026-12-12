#!/usr/bin/env bash
# Nainštaluje nginx vhost a pri zlyhaní `nginx -t` vráti presne pôvodný stav.
# Na serveri beží ako root:  sudo bash -s -- <domena> <novy.conf> < deploy/install-vhost.sh
# Cesty a príkazy sa dajú prepísať premennými (kvôli testu v test/install-vhost.sh).
set -euo pipefail

DOMAIN=$1
NEW=$2
NGINX_DIR=${NGINX_DIR:-/etc/nginx}
LE_DIR=${LE_DIR:-/etc/letsencrypt/live}
NGINX=${NGINX:-nginx}
RELOAD=${RELOAD:-systemctl reload nginx}

AVAIL=$NGINX_DIR/sites-available/$DOMAIN
ENABLED=$NGINX_DIR/sites-enabled/$DOMAIN

test -f "$LE_DIR/$DOMAIN/fullchain.pem" || { echo "Chýba certifikát $LE_DIR/$DOMAIN — vhost nemením"; exit 1; }

if [ -f "$AVAIL" ] && cmp -s "$NEW" "$AVAIL" && [ -L "$ENABLED" ]; then
    echo '   bez zmeny'
    exit 0
fi

# Zapamätať si pôvodný stav: súbor v sites-available a odkaz v sites-enabled.
BAK=$(mktemp)
trap 'rm -f "$BAK"' EXIT
had_avail=no
if [ -f "$AVAIL" ]; then
    had_avail=yes
    cp -p "$AVAIL" "$BAK"
    diff -u "$AVAIL" "$NEW" || true
fi
had_link=no
link_target=
if [ -L "$ENABLED" ]; then
    had_link=yes
    link_target=$(readlink "$ENABLED")
elif [ -e "$ENABLED" ]; then
    echo "$ENABLED nie je odkaz — nechávam to na ručnú kontrolu"
    exit 1
fi

install -o "$(id -u)" -g "$(id -g)" -m 644 "$NEW" "$AVAIL"
ln -sfn "$AVAIL" "$ENABLED"

if ! $NGINX -t; then
    echo 'nginx -t zlyhal — vraciam pôvodný stav'
    if [ $had_avail = yes ]; then
        cp -p "$BAK" "$AVAIL"
    else
        rm -f "$AVAIL"
    fi
    if [ $had_link = yes ]; then
        ln -sfn "$link_target" "$ENABLED"
    else
        rm -f "$ENABLED"
    fi
    exit 1
fi
$RELOAD
