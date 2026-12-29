# Optional integrations

The default [Compose setup](../compose.yaml) runs Folio with Calibre OPDS. For private use, each option below is independent. The static demo has no connection to these services.

## Goodreads community scores

Folio uses Goodreads-specific catalog data and supports a [metadata export](operations.md#metadata) or an imported Goodreads CSV. The personal score and reviews in a CSV stay out of the import. A missing score stays blank.

For explicit lookups, put a restricted API.SH key in `secrets/apish` using a private editor. Make the file readable by the container user, with no group or public access. Limit the key to Goodreads Book and Search, set a credit cap and check your provider balance first. Keep auto top-ups off if you only want to use existing credit. Never put a key in a build argument, the repository, a screenshot or a client setting.

Add the following to a local `compose.override.yaml`. If you already have an override, merge these entries into it.

```yaml
services:
  folio:
    environment:
      FOLIO_APISH_KEY_FILE: /run/secrets/apish
    secrets:
      - apish
secrets:
  apish:
    file: ./secrets/apish
```

Check with `docker compose config -q` and recreate with `docker compose up -d --no-build --pull never --wait` after loading or building your image. Open a book without a score and choose **Get rating via API.SH**. Review the edition and confirm the lookup. This shares a Goodreads ID or ISBN with the provider and can cost credits even if a match fails. A verified rating is saved in Folio. Clear lookups in Settings to remove that layer. Disabling the secret stops new lookups.

## Shelfmark and Audiobookshelf

Use either or both. Folio connects from its private backend. The [fictional demo](https://folio-sample-library.vercel.app/) never calls these servers. No external relay or Python server is needed.

1. Run `sh scripts/setup.sh` in your private installation. This adds empty credential files if missing. Keep the existing owner and storage keys. If upgrading, make a [backup](operations.md#consistent-backup) first.
2. Copy `compose.providers.yaml` to `compose.override.yaml`. If you have an override, merge its environment entries, file mounts and top-level secret definitions instead of replacing it. Leave `FOLIO_RELAY` blank for direct connections.
3. Edit only the relevant settings in your private `.env` using the examples below. Use server roots reachable by Docker. A mount prefix or final `/api` is accepted. Never put a token, user info or query string in a URL. Leave any unused service URL blank.
4. Use a private editor for the secret files. Store just the raw token in each file without a prefix or quotes. Keep them at mode 0600 and readable by the container user. Leave unused token files empty. The files are mounted read-only.
5. Run `docker compose config -q` and `docker compose up -d --no-build --pull never --force-recreate --wait` after loading or building the current image. Check **Settings → Library & downloads**. Only configured services are shown. A new provider is enabled by default unless previously disabled in Settings.

**Audiobookshelf**. Create a dedicated account permitted to read only the required library. Use its bearer token in `secrets/audiobookshelf`. Set the exact library ID from the library URL or [Audiobookshelf API](https://api.audiobookshelf.org/). The service needs a paginated book library with minified metadata and item covers. Only recordings with audio files are indexed. Set `ABS_PUBLIC_URL` to the private web address your phone can reach if it differs from `ABS_URL`. Folio opens `/item/{id}` without a token. Your browser must be signed in to Audiobookshelf. Folio has no player.

```dotenv
ABS_URL=https://audio.example.test
ABS_LIBRARY_ID=example-library-id
```

Verify a known title and narrator after a refresh. A failed or incomplete page leaves the previous index available. If you switch to a different provider account or library, first disconnect the old catalog in Folio to clear its cached metadata.

**Shelfmark**. Put the server's full API key in `secrets/shelfmark`. The [Shelfmark key guide](https://github.com/calibrain/shelfmark/blob/main/docs/api-access.md) explains that this key confers administrator access. The statistics-only key cannot search or queue releases. Use a trusted, private HTTPS endpoint and protect Folio access accordingly. No key is returned to the browser.

```dotenv
SHELFMARK_URL=https://shelf.example.test
SHELFMARK_SOURCES=prowlarr
```

Enter one to three comma-separated source IDs enabled in your Shelfmark installation. Check that it supports manual source queries through `GET /api/releases`, selected editions via `POST /api/releases/download` and the `/api/activity/snapshot` and `/api/activity/history` endpoints. API compatibility varies by release. Your source must return a unique source ID, a title, a positive size in bytes and an EPUB or PDF format. With the audiobook library enabled it can also return M4B and MP3. Folio does not configure the indexer, client, limits or import destination. Set up that workflow in Shelfmark first.

Test an authorized title in **Search**. Searching queries the configured sources without queuing a download. Select only material you have permission to obtain. After confirmation, Folio checks for an existing request and forwards the chosen release. A lost acknowledgement is uncertain. Check Activity and Shelfmark before considering another selection. A completed transfer appears as ready only when Folio can match the imported item. An absent author, duplicate title or missing import can prevent that match. Use your existing importer for Calibre or Audiobookshelf.

**Transport and removal**. HTTPS is required by default. `FOLIO_PROVIDER_HTTP=1` also permits cleartext connections. Use this only for isolated local development with test keys. Redirects are rejected. To turn a feature off, use Settings. To remove its credentials, clear the corresponding URL, recreate the container, revoke the key upstream and remove its contents from the secret file. Removing a connector does not erase the stored index.

## Audiobook and discovery relay

Existing custom Unix-socket adapters are still supported as an alternative to the direct providers. Use this route for workflows that need their own eligibility checks, import receipts or external routing. Leave both service URLs blank. See the [client](https://github.com/linne/folio/blob/main/server/bridge.ts) and [fictional test adapter](https://github.com/linne/folio/blob/main/tests/mock-relay.ts).

An example local override for a relay socket follows. Create the socket directory and start your adapter first. Grant the app user access only to this socket. Anyone with socket access can act through the adapter. Keep its upstream credentials separate from Folio and grant the narrowest permissions your workflow needs.

```yaml
services:
  folio:
    environment:
      FOLIO_RELAY: /relay/catalog.sock
    volumes:
      - ./relay:/relay:ro
```

The adapter accepts HTTP POST over a Unix socket. Each request and response uses JSON with HTTP 200, except successful image responses. See [shared types](https://github.com/linne/folio/blob/main/client/shared/types.ts), [audio indexing](https://github.com/linne/folio/blob/main/server/audio.ts) and [job handling](https://github.com/linne/folio/blob/main/server/integrations.ts).

| Route | Request | Response |
| --- | --- | --- |
| `/audio` | Empty object | Complete array of recordings with stable `key`, `album`, title, author, narrator, summary, cover flag, duration in seconds and added time in milliseconds |
| `/cover` | Recording key in `id` | JPEG, PNG or WebP bytes with the matching media type |
| `/search` | Explicit search string in `q` | `rows` of editions and a `partial` flag. Use stable opaque IDs, short-lived handles and file sizes in bytes |
| `/submit` | Selected `id` and `handle` | `queued` boolean and optional error code. Validate the offer, permissions, availability and duplicates before accepting it |
| `/activity` | Empty object | Array of items with a stable 64-character lowercase hex ID, `at` in epoch seconds, `state`, optional percentage progress and verified destination or album ID if available |

## Using discovery and alerts

Enable the features you want in Settings. Use only catalogs and material you are authorized to access. Typing filters the local shelf immediately. When discovery is enabled, a pause of 450 ms sends searches of at least two characters to Shelfmark, even if you already own a match. Disable discovery in Settings to keep searches local. **Get**, **Add to Library** or **Add to Audiobookshelf** queues the selected edition. A completed transfer must match the library before it can open. An uncertain result stays visible for review. A confirmed failure stays in Activity until you dismiss it or try another matching edition. The picker marks failed choices and the recommendation skips them. Your external service owns the transfer and import, and Folio reads the resulting library.

**Get & Send to Kindle** prepares a handoff once the book appears. Leave the tab open for this step. The user confirms the actual share or email. Closing the tab does not stop the external transfer. Reopen Activity to find the imported book. This applies to the interactive app. With the [optional API](../README.md#ai-agent--mcp-integration), an authorized combined request includes approval to submit the email after the server verifies the import.

Push alerts are opt-in and carry a ready or attention flag. They require private HTTPS and browser permission. Subscription information lives in the local database and is excluded from exported backups. On iPhone, install the web app before enabling alerts. Disable alerts before retiring an installation.

## Verification

Run `npm run test:discovery` and `npm run test:ratings` after building the clients. Both run with fictional data. Do not use real provider keys, mail recipients or download accounts in tests.
