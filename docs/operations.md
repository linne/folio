# Operating Folio

The standard installation uses the root [Compose file](../compose.yaml). Run commands from the installation directory as its owner. The supplied project name is `folio`. Do not run global Docker cleanup or remove the data volume during an update.

## Private proxy

Use private DNS and a valid certificate trusted by the browser. Scope listeners to your authorized private interface. Keep the service outside public router, proxy, tunnel and firewall routes. The Fastify container listens on port 3000 inside its own network. Docker publishes it only to the host loopback port selected in `.env`. A host proxy can use the following Nginx pattern, after replacing the private address, hostname and certificate paths. The example assumes the private interface is already access-controlled.

```nginx
server {
  listen 192.0.2.10:443 ssl;
  server_name folio.example.test;
  ssl_certificate /path/to/fullchain.pem;
  ssl_certificate_key /path/to/key.pem;
  client_max_body_size 21m;
  access_log off;
  location / {
    proxy_set_header Host $http_host;
    proxy_set_header X-Forwarded-Proto https;
    proxy_buffering off;
    proxy_cache off;
    proxy_pass http://127.0.0.1:4318;
  }
}
```

Never run a public wildcard rule for this service. A proxy in a different container needs a dedicated internal network instead of the host-loopback target. The Calibre hostname must resolve inside Folio. If Basic credentials are necessary, provide trusted upstream HTTPS. Never disable verification or enable the loopback test mode in a production bootstrap.

### Connecting to an HTTP-only Calibre-Web instance

Put a private TLS reverse proxy on the Calibre host. Forward the OPDS mount to the existing local HTTP listener, preserve the path and authorization header and use a certificate the Folio container trusts. Make the new hostname resolvable from the container. Keep the browser-facing Folio origin separate. A container cannot reach a host service through its own loopback address.

## Operator-managed OPDS account

For declarative startup, configure `CALIBRE_USERNAME` and mount a dedicated password file under `services.folio.volumes`, e.g. `./secrets/calibre:/run/secrets/calibre:ro`. Set `CALIBRE_PASSWORD_FILE=/run/secrets/calibre` in `.env`. Use the same permissions as the other secrets. An empty database attempts first connection at startup. Use the owner key and choose a library in the form if the feed lists multiple catalogs. If setup cannot reach Calibre, sign in and retry once the server is reachable.

Operator credentials take precedence over the connection form and override the saved password for that account. Removing the override returns to the previously encrypted password. Keep the same pinned source and username. Back up first if changing accounts. Remove managed settings before disconnecting if the next boot should remain unconfigured. Do not combine this option with direct sign-in.

## Direct OPDS sign-in

By default Folio requires its owner key. On a private installation with one trusted Calibre account, you can also let that account open Folio directly. Anyone who authenticates as that account will have full Folio owner access. Prefer a dedicated account with read and download rights. Keep the Folio owner key available for recovery.

1. Verify that the configured HTTPS OPDS root challenges unauthenticated requests and rejects invalid credentials. Anonymous catalogs and HTML sign-in screens cannot authorize a session. The private app keeps using the same pinned upstream for every connection.
2. Put only the approved username in `secrets/opds-user`. Use a private editor, restrict the file to mode 0600 and make it readable by container UID 1000. Merge this read-only mount into the existing local `compose.override.yaml`, retaining any other mounts.

   ```yaml
   services:
     folio:
       volumes:
         - ./secrets/opds-user:/run/secrets/opds-user:ro
   ```

3. Set `FOLIO_OPDS_LOGIN_USER_FILE=/run/secrets/opds-user` in the private `.env`. The private sign-in page will show the configured OPDS address before login. To display the familiar catalog URL for a local bridge, optionally set `CALIBRE_OPDS_ALIAS` to its full URL ending in `/opds`. Use an address without credentials or parameters. This alias is for display and input matching only. The browser submits credentials to Folio over HTTPS. Only the server contacts Calibre through `CALIBRE_BASE_URL`.
4. Run `docker compose config -q` and `docker compose up -d --build --wait`. Enter the allowed credentials directly in the form. First use saves the catalog name, encrypts the connection and starts indexing. Later sign-ins challenge Calibre again, retain the library and update any changed password after verification. Changing that password through sign-in invalidates earlier Folio sessions. A different user cannot unlock an existing catalog.
5. To restore key-only login, clear `FOLIO_OPDS_LOGIN_USER_FILE`, remove only its mount, then recreate Folio. Revoke any active sessions separately if necessary. Include the allowed username file in the protected configuration backup.

## Verification

Run `docker compose ps` and check that the app is healthy. `curl -fsS http://127.0.0.1:4318/api/health` on the host returns the version and redacted integration status. The legacy `/health` liveness route remains available. Test individual services in Settings. Keep the original Host and Authorization headers for `/mcp` and `/api/v1`, disable buffering for SSE and avoid logging private searches. An anonymous request to `/api/library` must return HTTP 401 with no-store. Verify the HTTPS URL from a permitted second device with ordinary certificate checks. Check that no wildcard port was published. Test Wi-Fi, cellular with VPN, and standalone launch separately. The readiness check does not depend on Calibre.

## Metadata

A read-only JSON export is useful when OPDS omits Goodreads identifiers. Run the following as the library operator with the appropriate path on the Calibre machine. The app container receives only the export directory. Keep it out of the repository and public demo.

```sh
umask 077
calibredb list --for-machine --fields uuid,identifiers,isbn --with-library "/path/to/library" > metadata/books.tmp.json &&
  mv metadata/books.tmp.json metadata/books.json
```

Set `CALIBRE_METADATA_FILE=/metadata/books.json` in `.env` and run `docker compose up -d`. Use Refresh. Later atomic replacements are picked up at the next scan. Match only exact library UUIDs. Supported identifiers include goodreads, grrating, grvotes and isbn. A bad export leaves the last valid map in place with a warning. The optional CSV import accepts at most 20 MiB. Blank scores are expected when neither source provides a reliable match.

## Kindle email

Find the Kindle address for your device and approve the sending address in your Amazon Personal Document settings. Use a TLS-capable SMTP account and a dedicated app password when supported. Edit the local `.env` with these settings.

| Key | Value |
| --- | --- |
| KINDLE_TO | One fixed Kindle destination |
| SMTP_FROM | Approved sending address |
| SMTP_HOST | Outgoing mail host |
| SMTP_PORT | 465 for implicit TLS or 587 for required STARTTLS |
| SMTP_USERNAME | Login name for authenticated SMTP |
| SMTP_MAX_MESSAGE_BYTES | Default 25000000 including MIME encoding, hard ceiling 50000000 |
| AMAZON_STORE | Default com, or a supported suffix such as de or co.uk |

Enter only the SMTP password into `secrets/smtp` with a private editor. Keep mode 0600 and ownership readable by UID 1000. Recreate the app with `docker compose up -d --force-recreate folio`. In **Settings → Kindle**, choose whether email should appear first. The UI asks for confirmation before each email. With private automation enabled, the authenticated write request authorizes one submission to this same fixed destination. If a result is unknown, check your Kindle library before trying again. Reopening Folio does not retry.

Remove `KINDLE_TO` and recreate to disable email. No live message is part of automated testing.

## Optional services

For additional audiobook, discovery and rating providers, see [integrations](integrations.md). Include local overrides in protected configuration backups and keep a separate recovery copy of provider credentials. Restoring an exported snapshot requires signing in again and re-enabling any push subscription.

## Consistent backup

Choose a protected directory. The command below makes a live SQLite snapshot and checks its integrity. The snapshot excludes sessions, push subscriptions and unfinished automation jobs so a restore cannot trigger an outstanding email. Existing external transfers remain under the control of Shelfmark. Encrypt the database and configuration archives before moving them off-host. The database contains private metadata and the encrypted OPDS connection. Keep a separate encrypted backup of the owner key, data key and any SMTP secret in a trusted vault. Check that you can retrieve them. A database alone cannot recover the encrypted credentials.

```sh
set -eu
umask 077
stamp=$(date -u +%Y%m%dT%H%M%SZ)
mkdir -p "backups/$stamp"
docker compose exec -T folio node scripts/backup.mjs > "backups/$stamp/folio.sqlite.tmp"
mv "backups/$stamp/folio.sqlite.tmp" "backups/$stamp/folio.sqlite"
docker image tag "$(docker inspect "$(docker compose ps -q folio)" --format '{{.Image}}')" "folio:rollback-$stamp"
tar -czf "backups/$stamp/config.tar.gz" .env compose.yaml
```

Also save any override, metadata export, proxy service files and matching code revision privately. The named volume is normally `folio_library`. Do not use a plain copy of an open WAL database.

## Restore and rollback

First verify the selected backup and take a separate pre-restore snapshot. Restore the matching private configuration and storage key. Run this from the app directory with the intended backup path. The procedure moves the current database and side files into a preserved directory in the volume before replacing it.

```sh
set -eu
test -s "$BACKUP"
docker compose stop folio
docker compose run --rm -T --no-deps folio node --input-type=module -e '
 import fs from "node:fs";
 import {DatabaseSync} from "node:sqlite";
 const dir=fs.mkdtempSync("/data/restore-");
 const copy=dir+"/incoming.sqlite";
 fs.writeFileSync(copy,fs.readFileSync(0),{mode:0o600});
 const check=new DatabaseSync(copy);
 if(check.prepare("PRAGMA integrity_check").get().integrity_check!=="ok" ||
    !check.prepare("SELECT 1 FROM sqlite_master WHERE name=?").get("books")) throw Error("Invalid Folio database");
 check.exec("DELETE FROM sessions");
 check.close();
 for(const suffix of ["","-wal","-shm"]){
   const file="folio.sqlite"+suffix;
   if(fs.existsSync("/data/"+file))fs.renameSync("/data/"+file,dir+"/"+file);
 }
 fs.renameSync(copy,"/data/folio.sqlite");
' < "$BACKUP"
docker compose up -d --no-build --wait
```

Unlock, check the catalog count and confirm a manual refresh. Test recovery on an isolated volume with synthetic data first. A restored copy can have an older email history. Check Kindle before any repeat send.

## Update and uninstall

1. Save a snapshot and rollback image with the preceding commands. Retain the older source and proxy configuration.
2. Keep the same project directory, private configuration, metadata, keys, overrides and named volume. For source installations, replace just the source files and run `docker compose config -q`, then `docker compose up -d --build --wait`. For a prebuilt installation, verify the new [release bundle](https://github.com/linne/folio/releases/latest) in a separate directory. Copy its new Compose file and scripts into the installation. Keep any local changes. Run `sh scripts/load-image.sh`, set `FOLIO_IMAGE` in `.env` to the version it reports, then run `docker compose config -q` and `docker compose up -d --no-build --pull never --wait`. Verify TLS and authenticated access. Close other windows before choosing Update Folio.
3. For rollback, restore the matching configuration. Set `FOLIO_IMAGE` to the rollback tag in `.env` so it persists across restarts. With the saved timestamp set, run `FOLIO_IMAGE="folio:rollback-$stamp" docker compose up -d --no-build --pull never --wait`. Restore the compatible database first if a schema migration requires it. Do not roll back the public demo with this command.
4. To remove the service, back up and run `docker compose down`. Keep the volume and separate recovery material. Remove only Folio’s proxy mapping. No upstream records change.

To revoke all sessions, stop the app, run `docker compose run --rm --no-deps folio node -e 'const {DatabaseSync}=require("node:sqlite");new DatabaseSync("/data/folio.sqlite").exec("DELETE FROM sessions")'`, then restart. For routine sign-out use the app menu. Disconnect is a separate confirmed operation that forgets the local library and upstream credentials.
