# Publish the static demo

The ZIP contains the site at its root. Serve only the contents of this archive. Keep local configuration, tests and the private service off the static host.

The [Folio website](https://foliopocket.app/) links to the [interactive demo](https://demo.foliopocket.app/) and [screenshot tour](https://demo.foliopocket.app/tour.html). Both use only the sample catalog. Reloading clears normal simulated jobs. Unresolved failures survive a reload in the same tab. The demo rebuilds them from fictional catalog IDs. Choose **Reset demo** in Settings to clear those failures, display choices and reading marks.

The demo’s **Settings → Give feedback on GitHub** link opens the public Discussions page in a separate tab. No search, library state or form values are sent with it.

## Rebuild and inspect

Use a clean source tree with Node 24, Python 3.10 or newer and no private configuration. The private entry point and server directory are unnecessary.

```sh
npm ci --ignore-scripts
npm run build:demo
npm run audit:demo
npm run test:demo
npm run pack:demo
npm run preview:demo
```

After interface changes, review all twelve fictional captures in `test-results/v2/` before running `node scripts/demo-tour.mjs`. This refreshes the tour images and their hashes. Build, audit and test again.

The publisher should review the output inventory in `dist/audit.json`, which remains outside the site. Open the local preview and verify the browser request list. From the complete development tree run the full browser suite before publishing. After any asset change rerun the audit. Hashes cover the exact 26 sample files, including the 13 downloads.

## Check the live Folio demo

After building and auditing the same version as the public site, run these checks from the repository root. They compare the published files with the local build, check the screenshot tour and exercise the fictional download workflow.

```sh
SITE=https://demo.foliopocket.app
node tests/demo-public.mjs "$SITE"
node tests/demo-tour.mjs "$SITE"
node tests/demo-discovery.mjs "$SITE"
```

## Cloudflare Pages Direct Upload

Use an authorized account and a new, free Pages project. Follow [Cloudflare’s Direct Upload guide](https://developers.cloudflare.com/pages/get-started/direct-upload/). In **Workers & Pages**, choose **Create application**, then the **Pages** option for uploading assets directly. Choose a unique project name such as `folio-sample-library`. Drop **folio-demo-static.zip** into the upload area and choose Deploy. Use the generated HTTPS address. Leave analytics, functions, custom domains, bindings and repository integration off.

Alternatively, in a new empty directory, put only the ZIP there and use the following commands. Change the name if it is taken. If creation fails, stop and choose a different name before the deploy command. Never target another site.

```sh
set -eu
project=folio-sample-library
unzip -q folio-demo-static.zip -d site
test -f site/index.html
test -f site/_headers
test -f site/404.html
npx wrangler@4 login
npx wrangler@4 pages project create "$project" --production-branch main
npx wrangler@4 pages deploy site --project-name "$project" --branch main
```

Record the actual HTTPS URL returned by Pages. In a clean session with the private service unavailable, check the sample shelf, search, rating sort, both formats and the preview disclosure. Check all thirteen original downloads. Inspect the network log for same-origin GET and HEAD requests only. Set SITE to the returned origin without a trailing slash and run the checks below.

```sh
curl -fsSI "$SITE/"
curl -fsSI "$SITE/demo-data/catalog.json"
curl -sS -o /dev/null -w '%{http_code}\n' "$SITE/api/session"
curl -sS -o /dev/null -w '%{http_code}\n' "$SITE/missing.epub"
```

Both unknown paths must return 404. Check the CSP, frame restriction, no-referrer policy and disabled web sharing from [the header rules](../scripts/headers). Cloudflare documents [custom headers](https://developers.cloudflare.com/pages/configuration/headers/) and [404 routing](https://developers.cloudflare.com/pages/configuration/serving-pages/). For a rollback, select the previous verified production deployment of this Pages project, or upload its saved ZIP to the same project. The private installation is independent.
