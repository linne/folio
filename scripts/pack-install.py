"""Build a small standalone installer from an explicit list of public files."""
from pathlib import Path
import json
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

version = json.loads(Path("package.json").read_text())["version"]
out = Path("dist") / f"folio-{version}-install.zip"
out.parent.mkdir(exist_ok=True)
files = [
    ".env.example", "compose.yaml", "compose.providers.yaml",
    "scripts/setup.sh", "scripts/load-image.sh", "LICENSE", "SECURITY.md",
    "docs/openapi.yaml", "docs/operations.md", "docs/nas.md", "docs/integrations.md",
]
with ZipFile(out, "w") as archive:
    for name in files:
        src = Path(name)
        assert src.is_file() and not src.is_symlink()
        text = src.read_text()
        if name == "compose.yaml":
            text = text.replace("    build:\n      context: .\n", "")
            assert "build:" not in text
        if name in ("compose.yaml", ".env.example"):
            assert "folio:" + version in text
        if name == "scripts/load-image.sh":
            assert "version=" + version + "\n" in text
        info = ZipInfo(name, (2026, 1, 1, 0, 0, 0))
        info.external_attr = 0o100644 << 16
        archive.writestr(info, text.encode(), compress_type=ZIP_DEFLATED)
with ZipFile(out) as archive:
    assert archive.testzip() is None
    assert set(archive.namelist()) == set(files)
print(out)
