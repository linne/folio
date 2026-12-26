"""Check only the curated sample subtree. The built UI needs separate checks."""
import argparse
import hashlib
import json
from pathlib import Path
import sys


def require(ok, message):
    if not ok:
        raise ValueError(message)


def check(root):
    index = Path(__file__).with_name("demo-assets.json")
    data = index.read_bytes().replace(b"\r\n", b"\n")
    require(hashlib.sha256(data).hexdigest() == "7b7753e4e3ea8db7282fa2cd5055906e33459d00a3fb2b1836475db1bfc642cf", "The reference list changed")
    expected = json.loads(data)
    require(root.is_dir() and not root.is_symlink(), "Expected a sample directory")
    actual = set()
    dirs = set()
    for f in root.rglob("*"):
        path = f.relative_to(root).as_posix()
        require(not f.is_symlink(), "Unexpected symbolic link")
        if f.is_dir():
            dirs.add(path)
            continue
        require(f.is_file() and path in expected, "Unexpected file in sample directory")
        require(hashlib.sha256(f.read_bytes()).hexdigest() == expected[path],
                "Sample data changed without review")
        actual.add(path)
    require(actual == set(expected) and dirs == {"covers", "files"}, "Sample tree differs")
    catalog = json.loads((root/"catalog.json").read_text(encoding="utf8"))
    require(catalog.get("fictional") is True and catalog.get("schema") == 1,
            "Expected the fictional catalog")
    books = catalog["books"]
    require([b["id"] for b in books] == [f"sample-{i:02}" for i in range(1,13)],
            "Unexpected book IDs")
    referenced = {"catalog.json"}
    formats = []
    for book in books:
        referenced.add(book["cover"])
        for asset in book["formats"]:
            referenced.add(asset["file"])
            formats.append(asset["format"])
    require(referenced == actual and len(actual)==26, "Mismatched asset links")
    require(formats.count("epub")==11 and formats.count("pdf")==2, "File count mismatch")
    require(sum(b["rating"] is not None for b in books)==9, "Rating count mismatch")
    print("OK  public samples match the reviewed set of 26 files")
    print("    12 fictional books, 12 covers, 9 sample ratings, 11 EPUBs, 2 PDFs")
    print("    This checks the sample directory only. Audit the entire site separately.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path, nargs="?",
                        default=Path(__file__).resolve().parents[1]/"demo-data")
    try:
        check(parser.parse_args().directory)
    except (OSError, ValueError, KeyError, TypeError) as error:
        print(f"FAIL  {error}", file=sys.stderr)
        raise SystemExit(1)
