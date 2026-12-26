# Dependency notices

`npm run notices` reads the lockfile and installed runtime packages. Two packages omit separate license files from their npm archives. The generator uses the versioned files in this directory for them.

- [abstract-logging 2.0.1](https://www.npmjs.com/package/abstract-logging/v/2.0.1) links to [the author's MIT notice](https://jsumners.mit-license.org/).
- [saxes 6.0.0](https://github.com/lddubeau/saxes/blob/v6.0.0/LICENSE) includes its ISC license and notices for earlier work in the upstream source tree.

The browser builds also include a local `notices.txt` with the client, font and icon license texts. The Docker build uses the official Node.js Debian image and its distribution packages, which retain their own copyright notices and licenses.
