import { createRoot } from "react-dom/client";
import { useState, useEffect } from "react";
import { Download } from "lucide-react";
import { Library, type Provider } from "../shared/Library";
import { compare, fold, type Book } from "../shared/model";
import { Sheet, Modal, Problem, Rating } from "../shared/ui";

function App() {
  const [guide, setGuide] = useState(false);
  const [books, load] = useState<Book[]>(),
    [error, fail] = useState(false);
  useEffect(() => {
    fetch("/demo-data/catalog.json", { credentials: "omit" })
      .then((r) => r.json())
      .then((data) => {
        if (data.fictional !== true || data.schema !== 1) throw Error();
        load(
          data.books.map((b: Book) => ({
            ...b,
            cover: "/demo-data/" + b.cover,
            formats: b.formats.map((f) => ({
              ...f,
              file: "/demo-data/" + f.file,
            })),
          })),
        );
      })
      .catch(() => fail(true));
  }, []);
  if (error)
    return (
      <Problem
        message="Can’t open the sample library"
        retry={() => location.reload()}
      />
    );
  if (!books)
    return (
      <p role="status" className="problem">
        Opening library…
      </p>
    );
  const provider: Provider = {
    demo: true,
    newest: true,
    revision: "samples",
    async page(q, sort) {
      const results = books.filter((b) =>
        fold([b.title, ...b.authors].join(" ")).includes(fold(q)),
      );
      if (sort !== "newest") results.sort(compare(sort));
      return { books: results, total: results.length };
    },
    async detail(id) {
      return books.find((b) => b.id === id) ?? null;
    },
    score: (b) =>
      b.rating && (
        <div className="score">
          <Rating demo book={b} />
          Sample rating
          {b.ratingCount != null && (
            <span>{b.ratingCount.toLocaleString("en-US")} ratings</span>
          )}
        </div>
      ),
    menu: (close) => (
      <>
        <p>Fictional books and ratings. Nothing is sent.</p>
        <button
          className="link"
          onClick={() => {
            close();
            setGuide(true);
          }}
        >
          How to self-host
        </button>
      </>
    ),
    Download: ({ format }) => (
      <a className="link download" href={format.file} download>
        <Download size={19} />
        Download sample {format.format.toUpperCase()}
      </a>
    ),
    Delivery: ({ book, format, close }) => (
      <Sheet {...{ book, format, close }}>
        <h2>Preview Send to Kindle</h2>
        <p>Demo only. Nothing will be sent.</p>
        <p>
          In your private library, you can share the file with the Kindle app or
          confirm an email to Kindle.
        </p>
        <button className="primary" onClick={close}>
          Close preview
        </button>
      </Sheet>
    ),
  };
  return (
    <>
      <Library provider={provider} />
      {guide && (
        <Modal label="How to self-host" close={() => setGuide(false)}>
          <h2>How to self-host</h2>
          <p>
            Folio runs on your own server with Docker Compose and a read-only
            Calibre catalog.
          </p>
          <ol>
            <li>
              Clone <code>github.com/linne/folio</code> on your private server.
              From the project directory, run <code>sh scripts/setup.sh</code>.
            </li>
            <li>
              Set your private HTTPS address and Calibre base URL in{" "}
              <code>.env</code>. Point your private HTTPS proxy at the loopback
              port in the installation guide.
            </li>
            <li>
              Run <code>docker compose up -d --build</code>. Open your private
              address, unlock with the generated owner key and connect Calibre.
            </li>
          </ol>
          <p>
            This preview uses fictional books. Your own library stays on your
            server.
          </p>
          <button className="primary" onClick={() => setGuide(false)}>
            Back to library
          </button>
        </Modal>
      )}
    </>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
