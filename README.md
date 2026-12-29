# Folio v2

Folio is a mobile-first companion for Calibre. Browse your covers, search by title or author, check a Goodreads community score and share the original book with Kindle. With an optional relay you can also browse audiobooks, compare editions and track new arrivals.

[Open the live demo](https://folio-sample-library.vercel.app/) · [Screenshot tour](https://folio-sample-library.vercel.app/tour.html) · [Self-host with Docker](#self-host-with-docker) · [See the desktop layout](docs/screenshots/shelf-1376.png) · [Report a bug](https://github.com/linne/folio/issues/new/choose)

<p>
  <img src="docs/screenshots/private-shelf.png" alt="Three columns of fictional books with ratings and bottom navigation" width="31%">
  <img src="docs/screenshots/private-book.png" alt="The Long Tide with an EPUB, community score and Kindle handoff" width="31%">
  <img src="docs/screenshots/share.png" alt="The share sheet with a prepared EPUB file" width="31%">
</p>

## Try the demo

Open the [fictional library](https://folio-sample-library.vercel.app/) or [Discover](https://folio-sample-library.vercel.app/#/discover). Try **Drift Atlas** to compare editions and watch a book arrive. Try **A Minor Season** for the audiobook view. Settings lets you simulate a failed download and try a different edition. Discovery, imports, listening and Kindle delivery are simulated. Only the fictional EPUBs and PDFs can be downloaded.

## Run locally

Use Node.js 24.14 or later in the 24.x series, npm and Python 3.10 or later. No Calibre server or account is required.

```sh
git clone https://github.com/linne/folio.git
cd folio
npm ci --ignore-scripts
npm run demo
```

Open [the sample library](http://127.0.0.1:4173/). Open **The Long Tide**, use **More options** to switch between EPUB and PDF and preview sending it to Kindle. All 12 books are fictional. Downloads contain short sample files. The preview sends nothing and has no access to your private library.

## Self-host with Docker

Folio serves one library for one owner. You need a Docker host with Compose and OpenSSL, a Calibre OPDS feed and a private HTTPS address your devices trust. Use your existing LAN or VPN. Keep your personal deployment off the public internet.

1. Clone the repository as above and run `sh scripts/setup.sh` from the project directory. It creates missing keys, a metadata folder and a private `.env`. Existing keys are preserved. Save separate encrypted backups of the keys.
2. Edit `.env`. Set `FOLIO_ORIGIN` to the full HTTPS origin including any nonstandard port, with no trailing slash. Set `CALIBRE_BASE_URL` to the address your container uses to reach Calibre. Include any mount prefix. A final `/opds` is optional. See [the example configuration](.env.example).
3. Point your [private HTTPS proxy](docs/operations.md#private-proxy) at `127.0.0.1:4318` on the Docker host. Give container UID 1000 read access to the secret files. Restrict access to the owner and container. If your Calibre server uses Basic authentication it also needs trusted TLS.
4. Start Folio and check its health.

```sh
docker compose config -q
docker compose up -d --build
docker compose ps
```

Open your private address. Unlock with the key from `secrets/owner`, then connect with a read-only Calibre account that can download books. The optional [direct OPDS sign-in](docs/operations.md#direct-opds-sign-in) allows one approved Calibre-Web account to use [this connection form](docs/screenshots/connect.png) without the separate owner-key step.

**On iPhone**, open the private address in Safari. Use **Share → Add to Home Screen**, enable **Open as Web App** if available and tap **Add**. When away from home, connect your VPN first. The service worker caches only the app shell. If Calibre goes down, the last complete catalog stays searchable while Folio is reachable.

## Using Folio

- **Library** groups matching ebook and audiobook editions under a single cover. Switch between three columns, large covers or a list. **Top rated** puts unrated books last and carries over to search. Theme, layout, reading marks and favourites stay on this device.
- **Discover and Activity** appear when an [optional relay](docs/integrations.md#audiobook-and-discovery-relay) is configured. Use **Find more books** to look beyond your own library. Review the recommended format, track the download and open it after import. Audio is an overview. Reading and playback stay in your existing apps.
- **Browse and search** by title or author, with or without accents. Sort by newest, title, author or rating. A failed refresh leaves the last complete catalog in place. Folio reads OPDS metadata and loads covers on demand. It never writes to Calibre.
- **Ratings** come first from Goodreads-specific Calibre metadata. An [optional metadata export](docs/operations.md#metadata) can fill in missing identifiers. To import a [Goodreads CSV](https://www.goodreads.com/review/import), choose **Settings → Goodreads → Import CSV** and review the matches. Folio uses community averages and matches by Goodreads ID or ISBN. Missing ratings stay blank. You can also [configure API.SH](docs/integrations.md#goodreads-community-scores) for individual lookups with confirmation.
- **Send to Kindle** prepares an EPUB or PDF. Tap **Share file**, choose Kindle in the system sheet and confirm there. If sharing is unavailable or the file exceeds 24 MiB, download it and open [Send to Kindle](https://www.amazon.com/sendtokindle).
- **Optional email** uses a [fixed Kindle address and approved sender](docs/operations.md#kindle-email). Each email requires confirmation. SMTP acceptance does not establish that a book arrived. Check Kindle if the result is uncertain.

Folio supports OPDS feeds from Calibre Content Server and Calibre-Web. Feed visibility depends on the server and account. Calibre-Web Automated, physical iPhone sharing and delivery to a physical Kindle still need device or installation testing. Folio does not convert books or sync reading progress.

## Project guide

| Task | Guide |
| --- | --- |
| Back up, restore or update a library | [Operations](docs/operations.md) |
| Configure ratings, discovery or audiobooks | [Optional integrations](docs/integrations.md) |
| Host the fictional demo separately | [Static site deployment](docs/public-demo.md) |
| Understand the client, API and SQLite index | [Architecture](docs/architecture.md) |
| Run tests or submit a change | [Contributing](CONTRIBUTING.md) |
| Report a security concern privately | [Security](SECURITY.md) |

## License

[MIT](LICENSE) © 2026 Folio contributors. Dependencies retain their own licenses. See [third-party notices](THIRD_PARTY_NOTICES.txt).

Folio is an independent project. It is unaffiliated with Calibre, Goodreads and Amazon.
