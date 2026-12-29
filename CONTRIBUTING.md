# Contributing to Folio

Keep the common task simple. A reader should be able to open a book, tap **Send to Kindle** and reach the system share sheet on the next tap. Use synthetic books, local feeds and a mail sink for all development and screenshots.

## Feedback

For a question or first impression, use [Discussions](https://github.com/linne/folio/discussions). Tell us which part of the demo or installation you tried, what you expected and what happened. For a repeatable bug or a concrete feature, use [the issue forms](https://github.com/linne/folio/issues/new/choose). These conversations are public. Please use fictional examples.

## Run the checks

Use Node.js 24.24, npm, Python 3.10 or later, curl with Digest support and Git. Run these commands from a clean checkout.

```sh
npm ci --ignore-scripts
npm run fixtures
npm run build
npm test
npx playwright install chromium webkit
npm run test:e2e
npm run pack:demo
```

After installing the dependencies and browsers, run the entire suite with `npm run verify`. This includes the discovery relay, rating provider, screenshot tour, simulated imports and all 13 fictional file downloads. The providers are test doubles.

On Linux, Playwright may also need system libraries. On a disposable CI runner, use `npx playwright install --with-deps chromium webkit`. For a quick UI review, `npm run demo` serves the static build on loopback.

- `npm run fixtures` validates both OPDS profiles, feed faults and the original sample files. The simulator uses a fixed, fictional account and listens on loopback only.
- `npm run verify` checks the OpenAPI contract, fixtures, builds, tests, browser flows and demo packaging. After changing the contract, regenerate it with `node scripts/openapi.mjs` and run `node scripts/openapi.mjs --check`. Use `npm run lint` for formatting checks. After building, `node scripts/check-runtime.mjs` tests the final application files with only production dependencies installed from the local npm cache.
- `npm run build` checks TypeScript, builds the two clients separately and audits the static site. Keep the private API, mail and import code out of the demo.
- `npm test` uses temporary databases and a local SMTP sink. Add regression coverage when fixing synchronization, ratings, sessions or delivery.
- `npm run test:e2e` exercises Chromium and WebKit. It writes screenshots and performance results to the ignored `test-results/` directory. Check widths of 320, 390, 430, 768 and 1376 pixels. Check text scaling, missing covers, focus, error recovery and keyboard navigation. Browser emulation cannot verify a physical share target.
- After changing dependencies, update the lockfile, run `npm run notices` and review the license changes. Keep copies of missing upstream notices in [licenses](licenses/README.md).

## Optional GitHub Actions

The [workflow template](docs/github-actions.yml) runs the verification steps and builds the Docker image on a Linux runner. To use it in your own fork, move the file to `.github/workflows/checks.yml` and commit it with an account authorized to manage workflows. It uses read-only repository access and no deployment credentials.

## Open a pull request

Fork the project, use a short branch name and explain the reader problem your change solves. Include test results and fictional screenshots for visible changes. Mention any new configuration, migration and rollback steps. Keep catalog access read-only. External actions require explicit intent and test doubles.

Before pushing, run `git diff --cached --check` and review each staged file. Never include a real server address, database, CSV export, downloaded book, owner key, credential, browser profile or deployment override. Report vulnerabilities [privately](SECURITY.md). Contributions use the project's [MIT license](LICENSE).
