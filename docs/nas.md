# Running Folio on a NAS

These are Docker Compose installation paths. Hardware, user mapping, package versions and proxy design vary. The images target Linux AMD64 and ARM64. Test on a spare project first and keep a separate backup. The NAS-specific steps have not been tested on physical appliances.

## Before you start

- Use a dedicated private directory on persistent storage. Keep it out of shared media, sync and web folders. Store the named SQLite volume on local Docker storage. Do not mount a Calibre database or put SQLite on an SMB or NFS share.
- Check `docker compose version`. The examples assume Docker Compose v2 or later. Your account must be allowed to use Docker. On a rootful Docker host that grants extensive control, so use a trusted administrator account.
- Have an existing private hostname with trusted HTTPS and an existing Calibre OPDS feed. Keep the published port on loopback. Do not enable public portals or port forwarding.
- For an unreleased checkout, use [the source build](../README.md#self-host-with-docker). The following prebuilt steps require published assets for the matching version.
- Download [the installation bundle and SHA256SUMS](https://github.com/linne/folio/releases/latest). Verify the bundle, extract it and open a terminal in that directory on the NAS. If you would rather build locally, use the [full source](https://github.com/linne/folio#self-host-with-docker).
- Run the wizard as the local owner. Use a private editor to set up [optional services](integrations.md) after the first successful launch.

```sh
sh scripts/setup.sh --wizard
sh scripts/load-image.sh
docker compose config -q
```

Choose the prebuilt image in the wizard. If the NAS has limited outbound access, download the appropriate release image on a trusted device, verify its SHA-256 and transfer it to the NAS. On AMD64, for instance, run `docker image load --input folio-2.2.0-linux-amd64.tar.gz` in place of the loader.

**Permissions**. The container runs as UID and GID 1000. On a rootful Linux host with a different administrator UID, give only UID 1000 read access to the mounted secret files. A POSIX ACL can allow file reads and directory traversal while keeping the original owner. Account for any Docker user namespace mapping. Some NAS products also apply their own ACLs. Check the listed files with the container user before startup.

```sh
docker compose run --rm --no-deps --pull never folio sh -c 'test -r /run/secrets/owner && test -r /run/secrets/storage && test -r /run/secrets/smtp'
```

If the check fails, fix access for that UID. Never make secrets world-readable or run Folio as root.

## Synology DSM

1. Use a model that supports [Container Manager projects](https://kb.synology.com/en-global/DSM/help/ContainerManager/docker_project). Store the bundle in a private project folder on a volume that is included in your backup plan.
2. Use the terminal workflow above from this folder. Start with `docker compose up -d --no-build --pull never --wait`. Check `docker compose ps`. Container Manager should show the running container. Keep using the same folder and project name for updates. Do not start a second copy from the Project wizard.
3. If using the DSM reverse proxy, route a **private-only** HTTPS hostname to HTTP on `127.0.0.1`, port 4318 on the same NAS. First check whether an existing public proxy or router mapping would also serve that hostname. Use a private access policy and a certificate trusted on your phone. Otherwise use an existing private proxy with the [same constraints](operations.md#private-proxy).
4. Open Folio over HTTPS, unlock with the generated owner key and connect the read-only OPDS account.

## Unraid

1. Enable Docker using the [Unraid Docker guide](https://docs.unraid.net/unraid-os/using-unraid-to/run-docker-containers/overview/). Check that a compatible Compose plugin is already available. Folio uses Compose directly. It does not require an Unraid app template.
2. Put the bundle in a private appdata directory dedicated to Folio on a local pool. Keep the directory off exported shares. Use the terminal steps above in that directory, then `docker compose up -d --no-build --pull never --wait`.
3. For a proxy running on the host, use `127.0.0.1:4318`. A container's loopback points to itself. If your proxy runs in Docker, connect only the proxy and Folio to a dedicated network in a local override and proxy to `http://folio:3000` from that network. Keep public hosts and untrusted containers off this network.
4. Verify a private HTTPS sign-in and an OPDS refresh. Recheck your Docker storage allocation and [back up the named volume](operations.md#consistent-backup) independently of your appdata share.

## Troubleshooting

If the service cannot reach Calibre, confirm its hostname resolves from Docker. If the process is healthy but the page fails, check the proxy and exact HTTPS origin, including any nonstandard port. Check the installed image with `docker compose images` and use the [operations guide](operations.md) for updates and recovery.
