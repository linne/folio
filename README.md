A modern, mobile-first self-hosted frontend for Calibre, Calibre-Web, Audiobookshelf, and Shelfmark—with unified book search and one-tap Send to Kindle.

# Folio

Browse your library, see Goodreads community ratings and choose an edition to add. Tap **Send to Kindle** to prepare an ebook, then confirm in the share sheet or by email. Reading and listening stay in your usual apps. One owner, one private server, [MIT license](LICENSE).

[Website](https://foliopocket.app/) · [Interactive demo](https://demo.foliopocket.app/) · [Screenshot tour](https://demo.foliopocket.app/tour.html) · [Self-host](#self-host-with-docker) · [Agent setup](#ai-agent--mcp-integration) · [Give feedback](https://github.com/linne/folio/discussions)

**Try it on your phone.** [Open Search](https://demo.foliopocket.app/#/search), look up **Drift Atlas** and choose **Add to Library**. Follow the simulated import in Activity, then preview **Send to Kindle**. The demo uses fictional books and needs no account.

<p>
  <img src="client/demo/tour-v2/shelf-light-390.webp" width="31%" alt="Fictional books on the Folio shelf">
  <img src="client/demo/tour-v2/search-light-390.webp" width="31%" alt="Local results above a new book available to get">
  <img src="client/demo/tour-v2/book-light-390.webp" width="31%" alt="Drift Atlas with its recommended edition and Kindle option">
</p>

## Self-host with Docker

You need Docker Compose v2, OpenSSL, a private HTTPS address and an OPDS feed accessible from Docker. Already running Folio? [Back up before upgrading](docs/operations.md#consistent-backup). Keep your keys, project name, overrides and storage.

### Install a prebuilt image

On Linux AMD64 or ARM64, download [the installer ZIP](https://github.com/linne/folio/releases/download/v2.2.0/folio-2.2.0-install.zip) and compare its SHA-256 with [the release checksums](https://github.com/linne/folio/releases/download/v2.2.0/SHA256SUMS). Extract it into a new private directory. Run these commands there. The loader downloads and verifies the matching image. Give UID 1000 [read access](docs/nas.md#before-you-start) to the mounted files before starting Folio.

```sh
sh scripts/setup.sh --wizard
sh scripts/load-image.sh
docker compose config -q
docker compose up -d --no-build --pull never --wait
curl -fsS http://127.0.0.1:4318/api/health
```

### Build from source

Start in the [full v2.2.0 source checkout](https://github.com/linne/folio/tree/v2.2.0).

1. Run `sh scripts/setup.sh`. It creates missing secrets and a private `.env`. Set `FOLIO_ORIGIN` and `CALIBRE_BASE_URL` there. Leave the image set to `folio:2.2.0` for a versioned local build. Give UID 1000 [read access](docs/nas.md#before-you-start) to the mounted files.
2. Use the included [compose.yaml](compose.yaml) for a normal install, or save this compact equivalent as `docker-compose.yml` in the source root. It builds the image here. No registry download of Folio is required.

```yaml
name: folio
services:
  folio:
    image: folio:2.2.0
    build: .
    env_file: .env
    environment:
      FOLIO_OWNER_KEY_FILE: /run/secrets/owner
      FOLIO_DATA_KEY_FILE: /run/secrets/storage
      # Optional services and the dedicated agent key are configured in .env
      # Leave MCP_ENABLED=false unless a trusted client needs it.
    user: "1000:1000"
    init: true
    restart: unless-stopped
    read_only: true
    cap_drop: [ALL]
    security_opt: ["no-new-privileges:true"]
    tmpfs: ["/tmp:size=16m,mode=1777,noexec,nosuid"]
    ports: ["127.0.0.1:${FOLIO_PORT:-4318}:3000"]
    volumes:
      - library:/data
      - ./metadata:/metadata:ro
    secrets: [owner, storage, smtp]
    healthcheck:
      test: ["CMD", "curl", "-fsS", "-o", "/dev/null", "http://127.0.0.1:3000/api/health"]
      interval: 30s
      timeout: 5s
      start_period: 20s
      retries: 3
secrets:
  owner: { file: ./secrets/owner }
  storage: { file: ./secrets/storage }
  smtp: { file: ./secrets/smtp }
volumes:
  library: {}
```

3. Use one Compose file consistently. These commands use the included file and automatically pick up `compose.override.yaml`. For the snippet, specify `docker compose -f docker-compose.yml` in each command and include any override explicitly with another `-f`.

```sh
docker compose config -q
docker compose up -d --build --wait
curl -fsS http://127.0.0.1:4318/api/health
```

Adjust 4318 if you changed the host port. Expect HTTP 200 and the version, overall status and four service summaries. A new installation can be `degraded` until Calibre is connected. Optional services may be `unconfigured`. A core database failure returns 503. This check uses local state. Run **Settings → Test connections** for individual live checks, including an SMTP handshake without sending mail.

**HTTPS and PWA.** Use a [private reverse proxy](docs/operations.md#private-proxy) with a trusted certificate. Forward the entire origin to `127.0.0.1:4318` on the Docker host. Preserve Host, Authorization and MCP headers, turn off caching and response buffering for streaming responses (SSE), and avoid logging queries or tokens. Use your existing private LAN or VPN. Keep ports closed to the internet.

**First sign-in.** Unlock with `secrets/owner`. Connect a read-only Calibre account with download permission, or let the configured account start indexing. Choose a catalog if prompted. On iPhone, open Folio in Safari, choose **Share → Add to Home Screen**, enable **Open as Web App** if offered and tap **Add**. The last complete index stays usable when Calibre is down. If Folio itself is offline, reconnect to the server and retry.

## What Folio Does (and Doesn't Do)

| Area | Folio does | Folio leaves to other tools |
| --- | --- | --- |
| Library | Index OPDS, group recordings with ebooks, search without accents and sort by rating, title, author or date | Editing Calibre records, conversion and reading progress |
| Ratings | Use Goodreads-specific metadata, [an optional export](docs/operations.md#metadata), matching CSV averages and optional [API.SH lookups](docs/integrations.md#goodreads-community-scores) | Guessing scores, scraping, using personal star ratings as averages |
| Acquisition | Rank editions, submit an explicit request to Shelfmark, track it and verify the import | Indexers, transfer clients and import rules in your existing setup |
| Audio | Show narrator and duration and open an owned recording in Audiobookshelf | Playback, player accounts and listening position |
| Kindle | Share an EPUB or PDF, download an original, or submit to a single approved SMTP destination | Confirming arrival on a physical device |

## How Folio Compares

| Alternative | Choose Folio when | Skip Folio when |
| --- | --- | --- |
| [Calibre-Web](https://github.com/janeczku/calibre-web) | You want a phone-first client for its existing OPDS feed. | You need to edit book metadata or read in the browser. |
| [Calibre-Web Automated](https://github.com/crocodilestick/Calibre-Web-Automated) | You already have an import pipeline and want a browsing and delivery interface. | You need a service to ingest and convert files automatically. |
| [BookLore](https://github.com/booklore-app/booklore) | You want to keep Calibre and Audiobookshelf as your catalogs. | You want multi-user library management, a built-in reader or device sync. |
| [Kavita](https://www.kavitareader.com/) | You choose books on your phone and read on Kindle. | Your priority is reading comics or manga in a browser. |

## Interactive Live Demo

[Open the fictional library](https://demo.foliopocket.app/), [view the desktop layout](client/demo/tour-v2/shelf-light-1376.webp) or [run this checkout locally](#run-locally). Use **Settings → Reset demo** between scenarios. All transfers, imports, listening and sends are simulated. Only the 13 fictional samples download.

| Scenario | Try it |
| --- | --- |
| A · Send an owned ebook | Search **The Long Tide**. Check EPUB and PDF under **In Your Library**, open the book and choose **Send to Kindle**. Watch the preview finish. |
| B · Add a book | Search **Drift Atlas** under **Available to Get**. Inspect the recommended EPUB and **Change edition**, then use **Add to Library**. Open the book from the completion notice. |
| C · Add and send | Choose **Get & Send to Kindle** on **Drift Atlas**. Open Activity from the pill during download. Watch import and delivery follow. |
| D · Recover | Enable **Fail next download** in Settings, get **Drift Atlas** and reopen its detail. Inspect **Technical details** and **Choose edition manually**. Close the picker and tap **Try next best edition**. |
| E · Listen | Filter Search to **Audiobooks**. Open **A Minor Season**, check the narrator and duration and choose **Add to Audiobookshelf**. Try the listening preview from the library. |

## Configuration Reference

Use [.env.example](.env.example) and [the provider guide](docs/integrations.md). Set only the services you use. Nonempty files override inline values. Missing files at configured paths are errors. Mount paths refer to the container. Use a private override for additional secret files and recreate the service after changes. Preserve the encrypted connection and existing user preferences when upgrading.

| Variable | Meaning and default |
| --- | --- |
| `FOLIO_IMAGE` | Compose image tag, locally built as `folio:2.2.0`. The compact snippet pins this directly. |
| `FOLIO_ORIGIN` | Required bare HTTPS origin with no trailing slash. |
| `FOLIO_PORT` | Host loopback port, 4318. Container port is 3000. |
| `FOLIO_DB` | SQLite file, `/data/folio.sqlite` on the persistent library volume. |
| `FOLIO_SESSION_DAYS` | Owner session lifetime, 30 days, range 1–90. |
| `FOLIO_OWNER_KEY_FILE`, `FOLIO_DATA_KEY_FILE` | Mounted `/run/secrets/owner` and `/run/secrets/storage`. Keep separate encrypted recovery copies. |
| `FOLIO_CONTAINER` | Docker sets 1 to listen inside its network. Outside Docker the server binds to loopback. |
| `CALIBRE_BASE_URL` | Required server or OPDS URL. Use trusted HTTPS for Basic authentication. |
| `CALIBRE_USERNAME`, `CALIBRE_PASSWORD`, `CALIBRE_PASSWORD_FILE` | Optional managed account. Provide both credentials for automatic connection. Otherwise use in-app setup. The managed password overrides the same saved account at runtime. |
| `CALIBRE_IP`, `CALIBRE_SOCKET` | Optional pinned IPv4 or mounted proxy socket. Otherwise resolve IPv4 at startup. |
| `CALIBRE_OPDS_ALIAS` | Optional display alias for a pinned upstream. |
| `FOLIO_OPDS_LOGIN_USER_FILE` | Optional [single-account OPDS login](docs/operations.md#direct-opds-sign-in). Mutually exclusive with managed credentials. |
| `CALIBRE_METADATA_FILE` | Optional UUID-matched JSON export under `/metadata`. |
| `ABS_URL`, `ABS_LIBRARY_ID` | Audiobookshelf server and one permitted library ID. Blank URL disables the provider. |
| `ABS_PUBLIC_URL` | Optional browser-reachable private Audiobookshelf base. Defaults to `ABS_URL`. No token is appended. |
| `ABS_TOKEN`, `ABS_TOKEN_FILE` | Dedicated read-only library token. |
| `SHELFMARK_URL`, `SHELFMARK_SOURCES` | Server URL and one to three configured source IDs. Default source `prowlarr`. Blank URL disables discovery. |
| `SHELFMARK_KEY`, `SHELFMARK_KEY_FILE` | Full Shelfmark API key. Keep this administrator secret server-side. |
| `FOLIO_PROVIDER_HTTP` | 0 requires HTTPS. 1 permits cleartext for isolated development only. |
| `FOLIO_RELAY` | Optional mounted Unix socket in place of built-in providers. |
| `FOLIO_APISH_KEY_FILE` | Optional restricted ratings lookup key. Check provider credit limits first. |
| `KINDLE_TO`, `SMTP_FROM` | One fixed Kindle destination and approved sender. Blank destination disables email. |
| `SMTP_HOST`, `SMTP_PORT` | SMTP server, default port 587 with STARTTLS. Use 465 for implicit TLS. |
| `SMTP_USERNAME`, `SMTP_PASSWORD`, `SMTP_PASSWORD_FILE` | Optional authentication. Use the mounted `/run/secrets/smtp` file. |
| `SMTP_MAX_MESSAGE_BYTES` | Message limit including encoding, 25,000,000 bytes by default, capped at 50,000,000. |
| `AMAZON_STORE` | Amazon storefront suffix for [manual delivery](https://www.amazon.com/sendtokindle), default `com`. |
| `FOLIO_API_KEY`, `FOLIO_API_KEY_FILE` | Optional dedicated private automation credential. No key means no authorized REST calls. |
| `MCP_ENABLED` | `false`. Set `true` with a dedicated key to enable Streamable HTTP. |

## AI Agent / MCP Integration

Optional. A bearer key grants library access and can submit real acquisitions and Kindle email. Use only with trusted clients on the private network. Leave it blank for ordinary phone use.

1. Generate a unique high-entropy key, for example with `(umask 077 && set -C && openssl rand -hex 32 > secrets/agent)`. Grant UID 1000 read access. Merge a read-only mount `./secrets/agent:/run/secrets/agent:ro` under `services.folio.volumes` in `compose.override.yaml`. Set `FOLIO_API_KEY_FILE=/run/secrets/agent`. Never reuse a login, upstream token or storage key.
2. For MCP, set `MCP_ENABLED=true`. Run `docker compose config -q` and `docker compose up -d --force-recreate --wait`. Use the exact HTTPS origin in your client, for example `https://folio.example.test/mcp`, transport **Streamable HTTP**. Have the client’s secret store supply `Authorization: Bearer <FOLIO_API_KEY>`. Keep tokens out of prompts, URLs and checked-in configuration.
3. Connect and list tools. Start with a library-only search. Have the agent show the selected book, format and action and ask for approval before each write. Treat any text returned by a provider as untrusted content. A write call itself authorizes the action, with **no further phone confirmation**.

| Tool | REST equivalent |
| --- | --- |
| `search_books` | `GET /api/v1/books?q=Drift&scope=library&media_type=ebook&limit=10` |
| `get_book_details` | `GET /api/v1/books/{id}` |
| `acquire_book` | `POST /api/v1/acquisitions` with `{"book_id":"<offer_id>"}` |
| `send_book_to_kindle` | `POST /api/v1/books/{id}/send-to-kindle` with `{"format":"epub"}` |
| `get_job_status` | `GET /api/v1/jobs/{job_id}` |

REST uses the same bearer header. Read [OpenAPI 3.1](docs/openapi.yaml) or fetch `GET /api/v1/openapi.json` with authentication. Search scopes are `library`, `discover` or `all`. The last two can contact Shelfmark. Check `partial` when a source fails. Use opaque IDs from the latest response. Offers expire in under ten minutes or at restart.

An accepted write returns HTTP 202. Poll the job until `completed` or `failed`. Acquisitions use the recommendation unless an edition is specified. Duplicate requests for an owned medium return 409 with `existing_book_id` unless explicitly overridden with `allow_duplicate`. Audiobook sends return 422. Only `kindle_device_id` of `default` is supported. Combined requests use `send_to_kindle: true` and email after a verified import.

For a **confirmed download failure**, inspect `error.next_recommended_edition_id` and submit that `edition_id` with the failed ID in `exclude_edition_ids` after approval. Search again if the offer expired. Never automatically replay an uncertain request. SMTP acceptance records submission to the mail server. Check Kindle separately.

## Privacy & Security

- Folio includes zero analytics or telemetry. Browser assets are local. The private service worker caches the application shell only. The server stores private library metadata in SQLite and encrypts the OPDS connection. Encrypt backups and protect the host.
- Calibre stays read-only. Shelfmark and its configured importer handle additions. When discovery is enabled, **Search sends queries of two or more characters to Shelfmark after a short pause**. Disable discovery in Settings for local-only searching. Optional rating lookups, notifications and email also contact their configured services.
- Keep Folio behind private HTTPS. Use mounted secret files and avoid printing interpolated Compose configuration. Back up the database, keys and private overrides separately. See [operations and recovery](docs/operations.md) and [security reporting](SECURITY.md).

## Feedback

Where did you hesitate on the way from **Search** to **Send to Kindle**? [Share your experience](https://github.com/linne/folio/discussions), [suggest a feature](https://github.com/linne/folio/issues/new?template=feature_request.yml) or [report a bug](https://github.com/linne/folio/issues/new?template=bug_report.yml). Use fictional examples. Keep personal libraries, keys and server details out of public posts.

## Run locally

Use Node.js 24.14 or later in the 24.x series, npm and Python 3.10 or later. No Calibre server or account is required.

```sh
npm ci --ignore-scripts
npm run demo
```

Open [the sample library](http://127.0.0.1:4173/). Open **The Long Tide**, use **More options** to switch between EPUB and PDF and preview sending it to Kindle. All 12 books are fictional. Downloads contain short sample files. The preview sends nothing and has no access to your private library.

## Project guide

| Task | Guide |
| --- | --- |
| Review release changes | [Changelog](CHANGELOG.md) |
| Install on a NAS | [Synology and Unraid](docs/nas.md) |
| Back up, restore or update a library | [Operations](docs/operations.md) |
| Configure ratings, discovery or audiobooks | [Optional integrations](docs/integrations.md) |
| Host the fictional demo separately | [Static site deployment](docs/public-demo.md) |
| Understand the client, API and SQLite index | [Architecture](docs/architecture.md) |
| Run tests or submit a change | [Contributing](CONTRIBUTING.md) |
| Report a security concern privately | [Security](SECURITY.md) |

## License

[MIT](LICENSE) © 2026 Folio contributors. Dependencies retain their own licenses. See [third-party notices](THIRD_PARTY_NOTICES.txt).

Folio is an independent project. It is unaffiliated with Calibre, Goodreads and Amazon.
