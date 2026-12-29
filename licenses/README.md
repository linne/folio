# Dependency notices

`npm run notices` reads the lockfile and installed runtime packages. Three packages omit separate license files from their npm archives. The generator uses the versioned files in this directory for them.

- [abstract-logging 2.0.1](https://www.npmjs.com/package/abstract-logging/v/2.0.1) links to [the author's MIT notice](https://jsumners.mit-license.org/).
- [saxes 6.0.0](https://github.com/lddubeau/saxes/blob/v6.0.0/LICENSE) includes its ISC license and notices for earlier work in the upstream source tree.
- [http_ece 1.2.1](https://www.npmjs.com/package/http_ece/v/1.2.1) uses the [upstream MIT notice](https://github.com/web-push-libs/encrypted-content-encoding/blob/main/LICENSE).

The browser builds also include a local `notices.txt` with the client, font and icon license texts. The Docker build uses the official Node.js Debian image and its distribution packages, which retain their own copyright notices and licenses.
