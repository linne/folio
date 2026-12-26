"""Create a reproducible Pages Direct Upload archive after a full output audit."""
import hashlib
import json
import pathlib
import subprocess
import zipfile

subprocess.run(["node", "scripts/audit.mjs"], check=True)
inventory = json.loads(pathlib.Path("dist/audit.json").read_text())["files"]
root = pathlib.Path("dist/demo")
archive = pathlib.Path("dist/folio-demo-static.zip")
with zipfile.ZipFile(archive, "w") as z:
    for name in sorted(inventory):
        info = zipfile.ZipInfo(name, (2026, 1, 1, 0, 0, 0))
        info.external_attr = 0o100644 << 16
        z.writestr(info, (root / name).read_bytes(), compress_type=zipfile.ZIP_DEFLATED)
with zipfile.ZipFile(archive) as z:
    assert z.testzip() is None and z.namelist() == sorted(inventory)
    for name, digest in inventory.items():
        assert hashlib.sha256(z.read(name)).hexdigest() == digest
print(archive, hashlib.sha256(archive.read_bytes()).hexdigest())
