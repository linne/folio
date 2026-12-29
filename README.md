# Folio

**Your Calibre library, in your pocket.** Browse books on your phone, check Goodreads ratings and send an EPUB to Kindle. Connect Audiobookshelf to see your recordings alongside ebooks. Add Shelfmark to find editions and track new arrivals.

Free and open source under the [MIT license](LICENSE). Runs on your own server. Calibre stays read-only.

[Open the live demo](https://folio-sample-library.vercel.app/) · [Screenshot tour](https://folio-sample-library.vercel.app/tour.html) · [Self-host with Docker](#self-host-with-docker) · [See the desktop layout](docs/screenshots/shelf-1376.png) · [Download v2.1.0](https://github.com/linne/folio/releases/tag/v2.1.0) · [Give feedback](https://github.com/linne/folio/discussions)

<p>
  <img src="docs/screenshots/private-shelf.png" alt="Fictional books in a three-column library with bottom navigation" width="31%">
  <img src="docs/screenshots/private-book.png" alt="The Long Tide with an EPUB, community score and Kindle handoff" width="31%">
  <img src="docs/screenshots/share.png" alt="The share sheet with a prepared EPUB file" width="31%">
</p>

## Try the demo

Open the [fictional library](https://folio-sample-library.vercel.app/) or [Discover](https://folio-sample-library.vercel.app/#/discover). Try **Drift Atlas** to compare editions and watch a book arrive. Try **A Minor Season** for the audiobook view. Settings lets you simulate a failed download and try a different edition. Discovery, imports, listening and Kindle delivery are simulated. Only the fictional EPUBs and PDFs can be downloaded.

## Self-host with Docker

Folio serves one library for one owner. You need a Docker host with Compose and OpenSSL, a Calibre OPDS feed and a private HTTPS address your devices trust. Use your existing LAN or VPN. Keep your personal deployment off the public internet.

### Quick install with a prebuilt image

**Linux AMD64 or ARM64** · [Synology and Unraid guide](docs/nas.md) · [Upgrading an existing installation](docs/operations.md#update-and-uninstall)

Download the [installer ZIP](https://github.com/linne/folio/releases/download/v2.1.0/folio-2.1.0-install.zip) and [SHA256SUMS](https://github.com/linne/folio/releases/download/v2.1.0/SHA256SUMS) from the [same release](https://github.com/linne/folio/releases/tag/v2.1.0). Check the ZIP against its entry in the checksum file. Extract into a new private folder and run the following there.

```sh
sh scripts/setup.sh --wizard
sh scripts/load-image.sh
```

Choose the prebuilt image when prompted. The loader selects the Docker server architecture and verifies the release checksum before loading the image. It leaves existing images in place. Docker and a trusted private HTTPS proxy are required. You also need OpenSSL, curl and either sha256sum or shasum on the host.

1. Point your [private proxy](docs/operations.md#private-proxy) at `127.0.0.1:4318` on this host. The HTTPS origin must match the address you entered. Calibre must be reachable **from Docker**. For Basic authentication it needs trusted HTTPS.
2. Give the container user (UID 1000) read access to its mounted secrets. Keep files private and save an encrypted copy separately. See [permissions](docs/nas.md#before-you-start).
3. Validate and start the service.

```sh
docker compose config -q
docker compose up -d --no-build --pull never --wait
docker compose ps
```

### Build from source

Use the same proxy and permissions. Choose **n** when asked about a prebuilt image.

```sh
git clone --branch v2.1.0 https://github.com/linne/folio.git
cd folio
sh scripts/setup.sh --wizard
docker compose config -q
docker compose up -d --build --wait
```

For a noninteractive setup, run `sh scripts/setup.sh` and edit `.env` using [the example](.env.example). The wizard never replaces an existing `.env`. Keep existing keys, overrides and volumes when [updating](docs/operations.md#update-and-uninstall).

### First sign-in

Open your private address. Unlock with the key from `secrets/owner`, then connect with a read-only Calibre account that can download books. The optional [direct OPDS sign-in](docs/operations.md#direct-opds-sign-in) allows one approved Calibre-Web account to use [this connection form](docs/screenshots/connect.png) without the separate owner-key step.

**On iPhone**, open the private address in Safari. Use **Share → Add to Home Screen**, enable **Open as Web App** if available and tap **Add**. When away from home, connect your VPN first. The service worker caches only the app shell. If Calibre goes down, the last complete catalog stays searchable while Folio is reachable.

## Using Folio

- **Library** groups matching ebook and audiobook editions under a single cover. Switch between three columns, large covers or a list. **Top rated** puts unrated books last and carries over to search. Theme, layout, reading marks and favourites stay on this device.
- **Discover and Activity** are available with the [optional Shelfmark connector](docs/integrations.md#shelfmark-and-audiobookshelf). Use **Find more books** to look beyond your own library. Review the recommended format, track the download and open it after import. Audio is an overview. Reading and playback stay in your existing apps.
- **Browse and search** by title or author, with or without accents. Sort by newest, title, author or rating. A failed refresh leaves the last complete catalog in place. Folio reads OPDS metadata and loads covers on demand. It never writes to Calibre.
- **Ratings** come first from Goodreads-specific Calibre metadata. An [optional metadata export](docs/operations.md#metadata) can fill in missing identifiers. To import a [Goodreads CSV](https://www.goodreads.com/review/import), choose **Settings → Goodreads → Import CSV** and review the matches. Folio uses community averages and matches by Goodreads ID or ISBN. Missing ratings stay blank. You can also [configure API.SH](docs/integrations.md#goodreads-community-scores) for individual lookups with confirmation.
- **Send to Kindle** prepares an EPUB or PDF. Tap **Share file**, choose Kindle in the system sheet and confirm there. If sharing is unavailable or the file exceeds 24 MiB, download it and open [Send to Kindle](https://www.amazon.com/sendtokindle).
- **Optional email** uses a [fixed Kindle address and approved sender](docs/operations.md#kindle-email). Each email requires confirmation. SMTP acceptance does not establish that a book arrived. Check Kindle if the result is uncertain.

Folio supports OPDS feeds from Calibre Content Server and Calibre-Web. Feed visibility depends on the server and account. Calibre-Web Automated, physical iPhone sharing and delivery to a physical Kindle still need device or installation testing. Folio does not convert books or sync reading progress.

## Feedback

Where did you hesitate on the way from **Find more books** to **Send to Kindle**? [Share your experience](https://github.com/linne/folio/discussions), [suggest a feature](https://github.com/linne/folio/issues/new?template=feature_request.yml) or [report a bug](https://github.com/linne/folio/issues/new?template=bug_report.yml). Use fictional examples. Keep personal libraries, keys and server details out of public posts.

## Run locally

Use Node.js 24.14 or later in the 24.x series, npm and Python 3.10 or later. No Calibre server or account is required.

```sh
git clone https://github.com/linne/folio.git
cd folio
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
