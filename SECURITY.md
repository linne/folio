# Security

## Report a vulnerability

Use [GitHub’s private vulnerability report form](https://github.com/linne/folio/security/advisories/new). If the form is unavailable, ask the maintainers for a private reporting channel without disclosing the vulnerability in a public issue.

Include the affected version, browser, deployment type, impact and a minimal reproduction using the fictional catalog. Remove hostnames, private URLs, request headers, email addresses, credentials, real titles and screenshots of personal accounts. Never attach a real library or database.

## Supported deployments

Use the latest maintained version on `main`. Run one instance per owner behind a trusted private HTTPS origin. The public demo is a separate static site. Never point it at a live backend.

- Keep the Docker port on host loopback. Use a dedicated private hostname and an access-controlled proxy. Disable request body logging and API caching at the proxy.
- Grant the Calibre account only the permissions needed for catalog access and downloads. Anyone who signs in through the optional direct OPDS login has full Folio owner access.
- Protect the SQLite volume, configuration and backups. The upstream password is encrypted. Indexed titles and metadata are readable by a server administrator. Store the encryption key separately from database snapshots.
- A Shelfmark API key has administrator access. Use a trusted private HTTPS service, restrict secret files to the container user and only enable providers you trust. Anyone with an authenticated Folio session can request items through a connected Shelfmark account. A dedicated Audiobookshelf account should have read access to just the selected library.
- Keep `FOLIO_API_KEY` dedicated to trusted clients. It permits reading the library, initiating an acquisition and sending a book via the configured mail account. Never place the key in a URL, public demo or prompt. To revoke access, remove or rotate the key and recreate the service. For MCP, enforce the configured hostname at the proxy. Leave `MCP_ENABLED=false` unless required.
- Disable discovery for local-only search. When enabled, paused queries go to the selected provider. Keep query strings, bearer headers and response bodies out of proxy logs.
- If a device is lost, [revoke sessions](docs/operations.md#update-and-uninstall). For a suspected credential leak, isolate Folio, rotate the affected keys and upstream credentials, and reconfigure the connection. Disconnect before replacing the storage key. Keep a protected recovery copy first.

See [operations](docs/operations.md) for installation, backup and recovery commands.

Keep optional provider keys, relay sockets and SMTP credentials out of the web root and Git. Avoid attaching search results, configuration dumps, logs or live download history to bug reports.
