# How Folio works

## Shared interface

The React components in `client/shared/v2` render Library, Search (including discovery), book details and Activity. Each Vite entry point provides a session. The static version uses an queue of fictional items and restores unresolved failures from tab storage. The self-hosted version uses authenticated requests and optional provider capabilities. Only a source-scoped ID or a fictional ID appears in a book link.

The library stays mounted behind the detail screen. Search terms and prepared ebook files stay in memory. Failed handoffs are saved in SQLite using an opaque ID, format, time and restricted reason code. The browser stores display choices and opaque IDs for favourites, reading marks and the reading list. Search and sort run on the in-memory metadata. A revision-bound cursor loads 48 records at a time. The first page can render immediately while Folio reads the rest. A revision change restarts that read. After initial indexing, a failed read leaves the last completed collection intact. The grid renders additional rows as the user scrolls. File links and full descriptions load on demand.

The private adapter joins an ebook and audiobook only on unambiguous title and author matches. The two records keep their own covers, ratings, formats and identifiers. The current edition selection uses saved language and format preferences. The catalog remains read-only. See [optional integrations](integrations.md) for search, offers, transfer receipts and push notifications.

## Private service

1. The private proxy terminates HTTPS. Fastify owns all `/api` paths. Random owner and storage keys live outside the SQLite volume. Login sets a host-only, secure, HttpOnly, same-site cookie scoped to `/api/`. The server stores a hash of the session identifier, an expiry and a separate mutation token. Login rotates the session. Session mutations verify the configured origin and session token. The separate automation interface uses a dedicated bearer secret. After login, cookie expiry defaults to 30 days. Login rate limiting is per apparent source IP, which may be shared behind a proxy.
2. The owner can connect after unlocking with a key. An optional [direct login](operations.md#direct-opds-sign-in) accepts one operator-approved account after a fresh OPDS challenge and a valid catalog response. Only the configured display URL and a setup flag are available before login in this mode. The display address never routes requests. The server encrypts the connection record with AES-256-GCM. The catalog, ratings and indexed text are readable by trusted server administrators. Secure the host and encrypt backups. The owner key grants full application access.
3. `server/upstream.ts` sends bounded GET requests through curl. Curl handles TLS, Basic and Digest challenges. Request options and credentials travel through stdin. No inherited proxy configuration or curl preferences are used. Links and redirects must stay within the configured scheme, authority and mount. Normal DNS is pinned to an IPv4 address at startup. Recreate the container after a planned IP change. An optional mounted Unix socket can carry verified TLS to a local proxy.
4. `server/catalog.ts` accepts Atom feeds, follows trusted branch and next links, normalizes UUIDs and plain text, and refuses DTDs, loops and inconsistent responses. The server prefers newest, then all books or an owner-selected branch. A normal scan rechecks branch heads, retries a moving catalog once and rereads an empty replacement. Page limits are 8 MiB, 15 seconds and 2,000 distinct pages. Feed changes outside observed page boundaries may require the next refresh.
5. `server/index.ts` stages a scan in memory. A first page can be previewed before publication. A transaction replaces the complete list and metadata together. Reopening an interrupted database clears the in-progress flag. Manual refresh joins a running job. Visible clients check every five minutes, with failure backoff. Cover requests use five upstream slots and bounded in-memory caching. Downloads begin only after user intent. Disconnect aborts scoped reads and invalidates credentials, imports, sessions, private links and the saved catalog.
6. CSV parsing occurs in the browser. The API accepts only minimized fields. Preview IDs expire after five minutes and bind to the session and catalog revision. Duplicate ISBNs, contradictory IDs and invalid scores do not supply community averages. The observation time records when Folio checked the data.
7. `server/files.ts` checks content type, file signatures and limits. The original route streams downloads. Share preparation is memory-bounded and cancellable. `server/mail.ts` constructs the complete MIME email before contacting the fixed SMTP server. A unique intent and binding are persisted before submission. An interrupted submission becomes unknown on restart. Another confirmation of the same book, file and destination is blocked for 60 seconds. Existing SMTP acceptance cannot be recalled by disconnecting.
8. A versioned service worker caches only enumerated JS, CSS, local fonts, icons and the offline document. Navigations use the network first. API calls, queries, mutations, links and books bypass the cache. When a worker is waiting, use Update Folio from Settings with only one window open, or close all windows and reopen. The worker never queues a transfer.

## Optional providers

The private service can call Shelfmark and Audiobookshelf directly through `server/providers.ts` or use an existing local adapter via `server/bridge.ts`. Only the operator chooses upstream URLs and secret files. The browser sees the enabled features and sanitized results. The direct client rejects redirects and caps responses. A failed audiobook page leaves the complete previous catalog intact.

When discovery is enabled, Shelfmark receives the search text after a 450 ms pause from two characters onward. Its raw releases stay in memory for selection by opaque handle. A separate session check and confirmation precede submission. Folio writes a pending job before dispatch and never automatically retries a lost acknowledgement. A completed transfer stays separate from a matching Calibre or Audiobookshelf record. The direct connector trusts the operator's Shelfmark installation for its configured sources, constraints and downstream import policy.

## Private automation

`server/contract.ts` defines five input schemas and the response types. `scripts/openapi.mjs` generates the JSON-compatible YAML document. `server/automation.ts` enforces bearer authentication for REST and the optional [MCP SDK](https://github.com/modelcontextprotocol/typescript-sdk) handler. The transport is stateless and supports JSON or event streams on POST. It has no standalone GET event channel. A browser session cannot authorize either interface.

`server/books.ts` reuses the library, acquisition manager, grouping and ranking functions. The static demo uses the same volume, ranking and activity presentation with fictional data. `server/operations.ts` stores an opaque job ID separately from the provider ID in SQLite. A combined send requires a verified new library match and unchanged destination binding. Restart marks interrupted email as uncertain unless acceptance was recorded. The server never replays an uncertain send.

`/api/health` reads local database state and a short-lived cache of owner-requested connection tests. It never triggers an upstream call.

## Static build

The demo provider reads only the verified sample catalog. Vite blocks private dependencies in its output graph. The static site uses system fonts and has no credentials, analytics, hosted backend, account setup, external rating links or delivery integration. The audit checks the signed-off asset list, hashes, build inventory and permitted file types. Playwright verifies the runtime request list and sample bytes.

## Limits

One process, one active catalog, one owner. No cross-user separation, database mounts, conversion, hosted identity, recurring delivery or reading-state synchronization. Use an independent provider for future delivery targets. The metadata export is optional and independent of catalog discovery. See [operations](operations.md) for deployment and [contributing](../CONTRIBUTING.md) for test coverage.
