"""Check Folio's synthetic catalog and simulated connection failures."""
import csv
from contextlib import contextmanager
from http.client import HTTPConnection
import io
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
from urllib.parse import urljoin
import xml.etree.ElementTree as ET
import zipfile

from fixture_server import make_server, ROOT, SAMPLE_AUTH, FORMATS

A = "{http://www.w3.org/2005/Atom}"
D = "{http://purl.org/dc/terms/}"


@contextmanager
def running(**kw):
    with make_server(port=0, **kw) as server:
        thread = Thread(target=server.serve_forever, args=(0.04,), daemon=True)
        thread.start()

        def fetch(path, code=200, auth=False, method="GET"):
            connection = HTTPConnection("127.0.0.1", server.server_port, timeout=3)
            try:
                connection.request(method, path, headers={"Authorization": SAMPLE_AUTH} if auth else {})
                r = connection.getresponse()
                assert r.status == code, (path, code, r.status)
                payload = r.read()
                if method != "HEAD":
                    assert len(payload) == int(r.getheader("Content-Length"))
                return payload, r.getheader("Content-Type")
            finally:
                connection.close()
        try:
            yield fetch
        finally:
            server.shutdown()
            thread.join()


def inspect_catalog(profile, mount):
    records, files, visited = [], [], set()
    with running(profile=profile, mount=mount) as get:
        nav = ET.fromstring(get(mount + "/opds")[0])
        link = nav.find(A+"entry/"+A+"link")
        assert link.get("rel") == ("subsection" if profile == "web" else None)
        page = link.get("href")
        while page:
            assert page.startswith(mount+"/opds/") and page not in visited
            visited.add(page)
            xml, typ = get(page)
            assert "kind=acquisition" in typ
            feed = ET.fromstring(xml)
            for entry in feed.findall(A+"entry"):
                records.append(entry)
                i = len(records)
                for asset in entry.findall(A+"link"):
                    href = asset.get("href")
                    payload, mime = get(href)
                    assert mime == asset.get("type")
                    if mime == "image/png":
                        assert payload.startswith(b"\x89PNG\r\n\x1a\n")
                        assert payload == (ROOT/"covers"/f"cover-{i:02}.png").read_bytes()
                        continue
                    fmt = next(k for k in FORMATS if FORMATS[k] == mime)
                    files.append((i, fmt))
                    if asset.get("length") is not None:
                        assert len(payload) == int(asset.get("length"))
                    assert payload == (ROOT/"files"/f"book-{i:02}.{fmt}").read_bytes()
                    if fmt == "epub":
                        with zipfile.ZipFile(io.BytesIO(payload)) as z:
                            assert z.testzip() is None
                            first = z.infolist()[0]
                            assert first.filename == "mimetype" and first.compress_type == 0
                            assert z.read(first) == b"application/epub+zip"
                            for name in ("content.opf", "nav.xhtml", "META-INF/container.xml", "chapter.xhtml"):
                                ET.fromstring(z.read(name))
                    else:
                        assert payload.startswith(b"%PDF-") and payload.rstrip().endswith(b"%%EOF")
            more = feed.find(A+"link[@rel='next']")
            page = urljoin(page, more.get("href")) if more is not None else None
        assert len(records) == 12 and len(visited) == 2
        assert len({r.findtext(A+"id") for r in records}) == 12
        assert records[9].findtext(A+"title") == "Night Ferries"
        assert files == [(1,"epub"),(1,"pdf"),(2,"epub"),(3,"epub"),(4,"pdf")] + [
            (i, "epub") for i in range(5,13)]
        assert len(list((ROOT/"covers").glob("*.png"))) == 12
        assert sum(len(e.findall(A+"link[@type='image/png']")) for e in records) == 12
    print(f"OK  {profile} {mount or '/'}  2 pages, 12 books, 12 covers, 11 EPUBs and 2 PDFs")
    return records


def faults():
    with TemporaryDirectory() as td:
        state = Path(td) / "scenario"
        with running(scenario_file=state) as get:
            for name, code in (("broken",503), ("loop",200), ("malformed",200)):
                state.write_text(name)
                get("/opds/new")
                body = get("/opds/new?offset=6", code)[0]
                if name == "loop":
                    assert b'href="?offset=6"' in body
                if name == "malformed":
                    try:
                        ET.fromstring(body)
                    except ET.ParseError:
                        pass
                    else:
                        raise AssertionError("Expected malformed XML")
            state.write_text("empty")
            assert not ET.fromstring(get("/opds/new")[0]).findall(A+"entry")
            state.write_text("login")
            assert get("/opds")[1] == "text/html"
            state.write_text("forbidden")
            get("/opds/download/1/epub/",403)
            state.write_text("missing-cover")
            get("/opds/cover/1",404)
            state.write_text("file-html")
            assert get("/opds/download/1/epub/")[1] == "text/html"
            state.write_text("ok")
            get("/opds/download/1/epub/")
            get("/opds/download/4/epub/",404)
            get("/opds",501,method="POST")
            assert get("/opds",method="HEAD")[0] == b""
    with running(auth=True) as get:
        get("/opds",401)
        get("/opds",auth=True)
    print("OK  8 error or edge scenarios, recovery, read-only routes and fixture Basic auth")


def isbn(raw):
    if raw.startswith('="') and raw.endswith('"'):
        raw = raw[2:-1]
    if len(raw)==10 and raw[:9].isdigit() and raw[-1] in '0123456789X':
        if sum((10-i)*(10 if d=='X' else int(d)) for i,d in enumerate(raw)) % 11:
            return None
        base = "978"+raw[:9]
        return base+str(-sum(int(d)*(1 if i%2==0 else 3) for i,d in enumerate(base))%10)
    if len(raw)==13 and raw.isdigit() and raw[:3] in ("978","979"):
        if sum(int(d)*(1 if i%2==0 else 3) for i,d in enumerate(raw))%10 == 0:
            return raw
    return None


def ratings(records):
    folder = ROOT/"ratings"
    meta = json.loads((folder/"metadata.json").read_text(encoding="utf8"))
    assert [e.findtext(A+"id") for e in records] == ["urn:uuid:"+row["uuid"] for row in meta]
    bare = {i: {"isbn": (e.findtext(D+"identifier") or "").split(":")[-1]}
            for i,e in enumerate(records,1)}
    ids = {r["id"]:r["identifiers"] for r in meta}
    scored = {i:r["grrating"] for i,r in ids.items() if "grrating" in r}
    assert scored == {1:"4.32",3:"4.07",5:"3.94",7:"4.26",10:"4.38"}

    def matches(filename, books):
        with (folder/filename).open(encoding="utf-8-sig", newline="") as f:
            rows = list(csv.DictReader(f))
        assert len(rows) == (4 if filename == "goodreads.csv" else 8)
        keys = [isbn(row["ISBN13"] or row["ISBN"]) for row in rows]
        accepted = {}
        for row,key in zip(rows,keys):
            if not 0 < float(row["Average Rating"] or 0) <= 5:
                continue
            gr = row["Book Id"]
            candidates = [i for i,r in books.items() if r.get("goodreads")==gr]
            if not candidates and key and keys.count(key) == 1:
                candidates = [i for i,r in books.items() if r.get("isbn")==key and
                              r.get("goodreads",gr)==gr]
            if len(candidates)==1:
                accepted[candidates[0]] = row["Average Rating"]
        return accepted
    assert matches("goodreads.csv",bare) == {4:"4.51",8:"4.11",11:"4.16"}
    new = matches("goodreads.csv",ids)
    assert new == {2:"4.18",4:"4.51",8:"4.11",11:"4.16"}
    assert len({**new,**scored}) == 9
    assert not matches("reject.csv",ids)
    print("OK  sample ratings 0 → 3 with CSV only, 5 → 9 with metadata, 8 rejected rows")


if __name__ == "__main__":
    if not __debug__:
        raise SystemExit("Run without Python optimization so assertions are enabled")
    records = inspect_catalog("web", "")
    inspect_catalog("native", "/books")
    faults()
    ratings(records)
    print("Fixture checks passed. App and device tests are separate.")
