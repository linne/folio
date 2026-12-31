# Changelog

## [2.2.0](https://github.com/linne/folio/releases/tag/v2.2.0)

- Search now groups owned titles and available editions, with filters for ebooks and recordings. With discovery enabled, **queries of two or more characters go to Shelfmark after a 450 ms pause**. Turn discovery off in Settings to search locally.
- Activity keeps failures visible, shows the next recommended edition and provides a manual picker. Audiobooks link to the configured Audiobookshelf address.
- Added private connection tests, declarative setup, a redacted `/api/health` endpoint and versioned Compose health checks.
- Added five bearer-protected automation operations, [OpenAPI](docs/openapi.yaml) and an opt-in Streamable HTTP MCP server. Leave the dedicated key unset to disable automation. Back up before upgrading. Recreate the service with the new image and keep the original data volume and keys.

[Compare with 2.1.0](https://github.com/linne/folio/compare/v2.1.0...v2.2.0)

## [2.1.0](https://github.com/linne/folio/releases/tag/v2.1.0)

- A guided first install validates your private address and Calibre URL before writing configuration. The original noninteractive setup still works.
- The release includes Docker images for Linux AMD64 and ARM64, a checksum verifier and a small installation bundle. Building from source remains available.
- Audiobookshelf can supply recordings directly. Shelfmark can supply search results, accept a selected edition and report progress. Each integration is optional. Existing custom Unix-socket relays remain supported.
- The demo links to feedback in GitHub Discussions. Added issue forms, a [NAS guide](docs/nas.md) and [provider setup](docs/integrations.md).
- No database migration or key rotation is needed. Existing installations can keep their current configuration. See [update and rollback](docs/operations.md#update-and-uninstall).

[Compare with 2.0.0](https://github.com/linne/folio/compare/v2.0.0...v2.1.0)

## [2.0.0](https://github.com/linne/folio/tree/v2.0.0)

- A unified library groups matching books and audiobooks. Search preserves sorting and supports accents.
- Added Discover, Activity, edition comparison and an optional relay for private import workflows.
- Introduced an interactive fictional library and screenshot tour for reviewing the interface without a server.
