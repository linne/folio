import { createRoot } from "react-dom/client";
import { useEffect, useState, useReducer } from "react";
import { Folio } from "../shared/v2/Folio";
import { active, includeArrivals, type Volume } from "../shared/v2/domain";
import { prepare } from "./catalog";
import { empty, queue } from "./simulation";
import "./demo.css";

function App() {
  const [catalog, load] = useState<Volume[]>(),
    [error, fail] = useState(false);
  const [state, dispatch] = useReducer(queue, empty);
  const busy = state.jobs.some(active);
  useEffect(() => {
    fetch("/demo-data/catalog.json", { credentials: "omit" })
      .then((r) => r.json())
      .then((data) => {
        if (
          data.fictional !== true ||
          data.schema !== 1 ||
          data.books.length !== 12
        )
          throw Error();
        load(prepare(data.books));
      })
      .catch(() => fail(true));
  }, []);
  useEffect(() => {
    if (!busy) return;
    const tick = () => dispatch({ type: "tick", now: Date.now() });
    const t = setInterval(tick, 120);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [busy]);
  useEffect(() => {
    if (state.ready) {
      const t = setTimeout(() => dispatch({ type: "dismiss" }), 6000);
      return () => clearTimeout(t);
    }
  }, [state.ready]);
  if (error)
    return (
      <main className="fallback">
        <p role="alert">Couldn’t open the sample library.</p>
        <button className="primary" onClick={() => location.reload()}>
          Try again
        </button>
      </main>
    );
  if (!catalog)
    return (
      <p className="fallback" role="status">
        Opening library…
      </p>
    );
  return (
    <Folio
      session={{
        ...state,
        volumes: includeArrivals(catalog, state.jobs),
        add: (v, options = {}, p) =>
          dispatch({ type: "add", now: Date.now(), v, p, options }),
        dismiss: () => dispatch({ type: "dismiss" }),
        simulate: (failure) => dispatch({ type: "simulate", failure }),
        remove: (id) => dispatch({ type: "remove", id }),
      }}
    />
  );
}
createRoot(document.getElementById("root")!).render(<App />);
