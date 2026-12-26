#!/bin/sh
set -eu
umask 077
mkdir -p secrets metadata
chmod 700 secrets metadata
if [ ! -e .env ]; then cp .env.example .env; fi
chmod 600 .env
for key in owner storage; do
  if [ ! -e "secrets/$key" ]; then
    (set -C; openssl rand -hex 32 > "secrets/$key")
  fi
  test -s "secrets/$key" || { echo "Restore the missing $key key from backup." >&2; exit 1; }
done
if [ ! -e secrets/smtp ]; then (set -C; : > secrets/smtp); fi
chmod 600 secrets/owner secrets/storage secrets/smtp
echo "Configuration is in .env. Keep secrets/ private and back it up separately."
if [ "$(id -u)" != 1000 ]; then
 echo "Make the files in secrets/ and metadata/ readable by container UID 1000 before starting." >&2
fi
