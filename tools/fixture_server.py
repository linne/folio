"""Folio's fictional OPDS test server. Standard library, loopback only."""
import argparse
import base64
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import re
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1] / "fixtures"
SCENARIOS = ("ok", "broken", "loop", "empty", "login", "forbidden",
             "missing-cover", "file-html", "malformed", "imported")
ATOM = "application/atom+xml;profile=opds-catalog;kind="
FORMATS = {"epub": "application/epub+zip", "pdf": "application/pdf"}
SAMPLE_AUTH = "Basic " + base64.b64encode(b"reader:demo-only").decode("ascii")


def make_server(port=4317, profile="web", mount="", scenario="ok",
                scenario_file=None, auth=False):
    if profile not in ("web", "native") or scenario not in SCENARIOS:
        raise ValueError("Unknown fixture profile or scenario")
    mount = mount.rstrip("/")
    if not re.fullmatch(r"(?:/[a-zA-Z0-9_-]+)*", mount):
        raise ValueError("Mount example /books")
    branch = "/opds/new" if profile == "web" else "/opds/navcatalog/fixture-latest"

    class Fixture(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def send_data(self, body=b"", mime="text/plain", status=200, filename=None):
            self.send_response(status)
            self.send_header("Content-Type", mime)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            if status == 401:
                self.send_header("WWW-Authenticate", 'Basic realm="fixture"')
            if filename:
                self.send_header("Content-Disposition", f'attachment; filename="{filename}"')
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(body)

        def do_HEAD(self):
            self.do_GET()

        def do_GET(self):
            if auth and self.headers.get("Authorization") != SAMPLE_AUTH:
                return self.send_data(status=401)
            state = scenario
            if scenario_file is not None:
                try:
                    state = Path(scenario_file).read_text(encoding="utf8").strip()
                except (OSError, UnicodeError):
                    return self.send_data(status=503)
            if state not in SCENARIOS:
                return self.send_data(status=503)
            u = urlsplit(self.path)
            if not u.path.startswith(mount + "/"):
                return self.send_data(status=404)
            path = u.path[len(mount):]
            if state == "login":
                return self.send_data(b"<html><title>Login</title></html>", "text/html")
            if path in ("/opds", "/opds/", branch) and u.query in ("", "offset=6"):
                nav = path != branch
                second = u.query == "offset=6"
                if nav and second:
                    return self.send_data(status=404)
                if second and state == "broken":
                    return self.send_data(status=503)
                if second and state == "malformed":
                    return self.send_data(b"<feed><entry>", ATOM + "acquisition")
                name = profile if nav else "empty" if state == "empty" else (
                    "page-2" if second else "page-1")
                xml = (ROOT / "catalog" / (name + ".xml")).read_text(encoding="utf8")
                if state == "imported" and name == "page-1":
                    # Simulate a finished import using a fictional dual-format file.
                    xml = xml.replace("The Long Tide", "Tide of Glass").replace("Ines Vale", "Tessa Stone")
                    xml = xml.replace("8000-000000000001", "8000-000000000013")
                    xml = xml.replace("<title>Tide of Glass</title>", "<title>Tide of Glass</title><series>Shore</series><series_index>2</series_index>")
                if second and state == "loop":
                    xml = xml.replace("</feed>", '<link rel="next" href="?offset=6"/></feed>')
                xml = xml.replace('href="/opds', f'href="{mount}/opds')
                return self.send_data(xml.encode(), ATOM + ("navigation" if nav else "acquisition"))
            cover = re.fullmatch(r"/opds/cover/([1-9]|1[0-2])", path)
            if cover:
                k = int(cover[1])
                if k == 1 and state == "missing-cover":
                    return self.send_data(status=404)
                return self.send_data((ROOT / "covers" / f"cover-{k:02}.png").read_bytes(),
                                      "image/png")
            asset = re.fullmatch(r"/opds/download/([1-9]|1[0-2])/(epub|pdf)/", path)
            if asset:
                k, fmt = int(asset[1]), asset[2]
                file = ROOT / "files" / f"book-{k:02}.{fmt}"
                if not file.is_file():
                    return self.send_data(status=404)
                if state == "forbidden":
                    return self.send_data(status=403)
                if state == "file-html":
                    return self.send_data(b"<html>Sign in</html>", "text/html")
                return self.send_data(file.read_bytes(), FORMATS[fmt], filename=file.name)
            self.send_data(status=404)

    return ThreadingHTTPServer(("127.0.0.1", port), Fixture)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--profile", choices=["web", "native"], default="web")
    parser.add_argument("--mount", default="")
    parser.add_argument("--scenario", choices=SCENARIOS, default="ok")
    parser.add_argument("--scenario-file", type=Path, help="Read the scenario name per request")
    parser.add_argument("--auth", action="store_true", help="Fixture only. Use reader / demo-only")
    parser.add_argument("--port", type=int, default=4317)
    args = parser.parse_args()
    with make_server(**vars(args)) as server:
        print(f"Fixture at http://127.0.0.1:{server.server_port}{args.mount.rstrip('/')}/opds",
              flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
