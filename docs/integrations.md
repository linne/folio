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

Check with `docker compose config -q` and recreate with `docker compose up -d --build --wait`. Open a book without a score and choose **Get rating via API.SH**. Review the edition and confirm the lookup. This shares a Goodreads ID or ISBN with the provider and can cost credits even if a match fails. A verified rating is saved in Folio. Clear lookups in Settings to remove that layer. Disabling the secret stops new lookups.

## Audiobook and discovery relay

The optional client in [server/bridge.ts](../server/bridge.ts) expects a trusted local adapter. This release includes the client, library and job tracking, notification support and a [fictional test adapter](../tests/mock-relay.ts). Supply your own adapter for your audiobook catalog, search services and import workflow. The test adapter is only a fixture. Folio cannot connect this socket directly to a remote Shelfmark or Audiobookshelf web address.

An example local override for a relay socket follows. Create the socket directory and start your adapter first. Grant the app user access only to this socket. Anyone with socket access can act through the adapter. Keep its upstream credentials separate from Folio and grant the narrowest permissions your workflow needs.

```yaml
services:
  folio:
    environment:
      FOLIO_RELAY: /relay/catalog.sock
    volumes:
      - ./relay:/relay:ro
```

The adapter accepts HTTP POST over a Unix socket. Each request and response uses JSON with HTTP 200, except successful image responses. See [shared types](../client/shared/types.ts), [audio indexing](../server/audio.ts) and [job handling](../server/integrations.ts).

| Route | Request | Response |
| --- | --- | --- |
| `/audio` | Empty object | Complete array of recordings with stable `key`, `album`, title, author, narrator, summary, cover flag, duration in seconds and added time in milliseconds |
| `/cover` | Recording key in `id` | JPEG, PNG or WebP bytes with the matching media type |
| `/search` | Explicit search string in `q` | `rows` of editions and a `partial` flag. Use stable opaque IDs, short-lived handles and file sizes in bytes |
| `/submit` | Selected `id` and `handle` | `queued` boolean and optional error code. Validate the offer, permissions, availability and duplicates before accepting it |
| `/activity` | Empty object | Array of items with a stable 64-character lowercase hex ID, `at` in epoch seconds, `state`, optional percentage progress and verified destination or album ID if available |

Enable the features you want in Settings. Use only catalogs and material you are authorized to access. Typing searches the local shelf. **Find more books** sends the query to the relay. **Get Book** or **Get Audiobook** queues the selected edition. A completed transfer must match the library before it can open. An uncertain result stays visible for review. A confirmed failure allows another matching edition. The adapter owns the transfer and import, and Folio reads the resulting library.

**Get & Send to Kindle** prepares a handoff once the book appears. Leave the tab open for this step. The user confirms the actual share or email. Closing the tab does not stop the external transfer. Reopen Activity to find the imported book.

Push alerts are opt-in and carry a ready or attention flag. They require private HTTPS and browser permission. Subscription information lives in the local database and is excluded from exported backups. On iPhone, install the web app before enabling alerts. Disable alerts before retiring an installation.

## Verification

Run `npm run test:discovery` and `npm run test:ratings` after building the clients. Both run with fictional data. Do not use real provider keys, mail recipients or download accounts in tests.
