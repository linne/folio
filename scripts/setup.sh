#!/bin/sh
set -eu
umask 077
die() { echo "$1" >&2; exit 1; }
[ -f .env.example ] && [ -f compose.yaml ] || die 'Run from the Folio project directory.'
[ "$#" -le 1 ] || die 'Use sh scripts/setup.sh [--wizard]'
case "${1:-}" in
  --wizard) wizard=yes ;;
  '') wizard=no ;;
  *) die 'Use sh scripts/setup.sh [--wizard]' ;;
esac
for path in .env secrets metadata secrets/owner secrets/storage secrets/smtp secrets/shelfmark secrets/audiobookshelf; do
  [ ! -L "$path" ] || die "Refusing symbolic link at $path."
done

# Only plain URL components can reach the dotenv file. No credentials,
# parameters, shell expansions, pasted comments or extra lines.
valid_url() {
  printf '%s\n' "$1" | LC_ALL=C awk -v kind="$2" '
  {
    if (kind=="origin" && $0 !~ /^https:\/\//) exit 1
    if ($0 !~ /^https?:\/\/[a-z0-9][a-z0-9.-]*(:[0-9]+)?(\/[a-zA-Z0-9._~-]+)*$/) exit 1
    sub(/^https?:\/\//, "")
    if (kind=="origin" && ($0 ~ /\// || $0 ~ /:443$/)) exit 1
    if ($0 ~ /\.\./ || $0 ~ /\/\.(\/|$)/) exit 1
    split($0, a, "/")
    split(a[1], host, ":")
    if (host[1] ~ /[.-]$/ || (index(a[1],":") && (host[2]+0<1 || host[2]+0>65535 || host[2] ~ /^0/))) exit 1
  }'
}

if [ "$wizard" = yes ]; then
  [ ! -e .env ] || die 'Existing .env preserved. Edit it directly to change an installation.'
  echo 'Folio setup · Use private addresses. Enter credentials later in the app.'
  printf 'Private HTTPS address for Folio (e.g. https://folio.example.test) > '
  IFS= read -r origin || die 'Cancelled.'
  origin=${origin%/}
  valid_url "$origin" origin || die 'Use a lowercase HTTPS origin without a path, login or default port.'
  printf 'Calibre catalog address reachable from Docker (e.g. https://books.example.test/opds) > '
  IFS= read -r catalog || die 'Cancelled.'
  catalog=${catalog%/}
  valid_url "$catalog" catalog || die 'Use a plain HTTP or HTTPS catalog URL without credentials or query parameters.'
  [ "$origin" != "${catalog%/opds}" ] || die 'The catalog must point to Calibre.'
  case "$catalog" in http://*) echo 'Basic authentication requires trusted HTTPS for Calibre.' ;; esac
  if [ -f Dockerfile ]; then
    default=n
    printf 'Use the prebuilt Folio 2.2.0 image? [y/N] > '
  else
    default=y
    printf 'Use the prebuilt Folio 2.2.0 image? [Y/n] > '
  fi
  IFS= read -r answer || die 'Cancelled.'
  case "${answer:-$default}" in
    y|Y|yes) prebuilt=yes ;;
    n|N|no) [ -f Dockerfile ] || die "Download the full source for a local build."
      prebuilt=no ;;
    *) die 'Choose yes or no.' ;;
  esac
fi

mkdir -p secrets metadata
chmod 700 secrets metadata
for key in owner storage; do
  if [ ! -e "secrets/$key" ]; then
    (set -C; openssl rand -hex 32 > "secrets/$key")
  fi
  test -s "secrets/$key" || die "Restore the missing $key key from backup."
done
for key in smtp shelfmark audiobookshelf; do
  if [ ! -e "secrets/$key" ]; then (set -C; : > "secrets/$key"); fi
done
chmod 600 secrets/owner secrets/storage secrets/smtp secrets/shelfmark secrets/audiobookshelf
if [ ! -e .env ]; then
  if [ "$wizard" = yes ]; then
    (set -C; sed -e "s|^FOLIO_ORIGIN=.*|FOLIO_ORIGIN=$origin|" \
      -e "s|^CALIBRE_BASE_URL=.*|CALIBRE_BASE_URL=$catalog|" .env.example > .env)
  else
    (set -C; cat .env.example > .env)
  fi
fi
chmod 600 .env
echo 'Configuration is in .env. Keep secrets/ private and back it up separately.'
if [ "$(id -u)" != 1000 ]; then
  echo 'Make the files in secrets/ and metadata/ readable by container UID 1000 before starting.' >&2
fi
if [ "$wizard" = yes ]; then
  echo 'Point a private HTTPS proxy at 127.0.0.1:4318 on this host. See docs/operations.md.'
  if [ "$prebuilt" = no ]; then
    echo 'Start with docker compose up -d --build --wait'
  else
    echo 'Next run sh scripts/load-image.sh'
    echo 'Then run docker compose up -d --no-build --pull never --wait'
  fi
  echo 'Open Folio and use secrets/owner to unlock it. Connect with a read-only catalog account.'
fi
