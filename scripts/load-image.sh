#!/bin/sh
# Load a versioned GitHub Release asset into Docker without starting a container.
set -eu
umask 077
version=2.2.0
base=https://github.com/linne/folio/releases/download/v$version
case "$(docker version --format '{{.Server.Arch}}')" in
  x86_64|amd64) arch=amd64 ;;
  arm64|aarch64) arch=arm64 ;;
  *) echo 'Use the Dockerfile on this architecture.' >&2; exit 1 ;;
esac
if docker image inspect "folio:$version" >/dev/null 2>&1; then
  echo "folio:$version already exists. Leaving that image untouched." >&2
  exit 1
fi
file="folio-$version-linux-$arch.tar.gz"
tmp=$(mktemp -d)
tmp=$(cd "$tmp" && pwd -P)
trap 'rm -f "$tmp/$file" "$tmp/SHA256SUMS" "$tmp/check"; rmdir "$tmp"' EXIT
cd "$tmp"
for part in "$file" SHA256SUMS; do
  curl --proto '=https' --proto-redir '=https' --fail --show-error --silent --location --output "$part" "$base/$part"
done
awk -v f="$file" '$2==f && length($1)==64 && $1 ~ /^[a-f0-9]+$/ {print $1 "  " f; found++} END{if(found!=1)exit 1}' SHA256SUMS > check
if command -v sha256sum >/dev/null; then sha256sum -c check; else shasum -a 256 -c check; fi
docker image load --input "$file"
test "$(docker image inspect "folio:$version" --format '{{.Os}}/{{.Architecture}}')" = "linux/$arch"
echo "Loaded folio:$version. Set FOLIO_IMAGE=folio:$version in .env to use it."
