import { useFolio, Sheet, Choice } from "./common";
import { sortLabels, type Prefs, type Density } from "./domain";
import { methods } from "./Detail";
import {
  Activity,
  BookOpen,
  ChevronRight,
  ChevronDown,
  Columns3,
  Grid2X2,
  List,
  RotateCcw,
  Images,
  MessageSquare,
} from "lucide-react";

export function SortSheet() {
  const { prefs, setPrefs, setPanel } = useFolio();
  return (
    <Sheet title="Sort & view" kind="sort-sheet">
      {(Object.keys(sortLabels) as Prefs["sort"][]).map((sort) => (
        <Choice
          key={sort}
          on={prefs.sort === sort}
          label={sortLabels[sort]}
          choose={() => {
            setPrefs({ sort });
            setPanel(null);
          }}
        />
      ))}
      <h3>Library layout</h3>
      <div className="switch density">
        {(["standard", "large", "list"] as Density[]).map((d) => (
          <button
            key={d}
            aria-pressed={prefs.density === d}
            onClick={() => {
              setPrefs({ density: d });
              setPanel(null);
            }}
          >
            {d === "standard" ? (
              <Columns3 />
            ) : d === "large" ? (
              <Grid2X2 />
            ) : (
              <List />
            )}
            {d[0].toUpperCase() + d.slice(1)}
          </button>
        ))}
      </div>
    </Sheet>
  );
}
export function Settings() {
  const { prefs, setPrefs, setPanel, state, showActivity } = useFolio();
  const field = (
    key:
      | "preferredAudioFormat"
      | "preferredEbookFormat"
      | "preferredLanguage"
      | "method",
    title: string,
    options: string[],
  ) => (
    <label className="setting">
      {title}
      <span className="select-wrap">
        <select
          value={prefs[key]}
          onChange={(e) => setPrefs({ [key]: e.target.value })}
        >
          {options.map((o) => (
            <option key={o} value={o}>
              {key === "method"
                ? o
                : key === "preferredLanguage"
                  ? (
                      {
                        en: "English",
                        de: "German",
                        fr: "French",
                        es: "Spanish",
                      } as Record<string, string>
                    )[o]
                  : o.toUpperCase()}
            </option>
          ))}
        </select>
        <ChevronDown size={15} />
      </span>
    </label>
  );
  return (
    <Sheet title="Settings">
      <p>
        Folio v2 demo · Fictional books and sample ratings. Downloads, listening
        and Kindle delivery are previews.
      </p>
      <button className="line" onClick={showActivity}>
        <Activity />
        Activity
        <ChevronRight className="end" />
      </button>
      <a
        className="line"
        href="https://github.com/linne/folio/discussions"
        target="_blank"
        rel="noopener noreferrer"
      >
        <MessageSquare />
        Give feedback on GitHub
        <ChevronRight className="end" />
      </a>
      <h3>Appearance</h3>
      <div className="switch">
        {(["system", "light", "dark"] as const).map((theme) => (
          <button
            key={theme}
            aria-pressed={prefs.theme === theme}
            onClick={() => setPrefs({ theme })}
          >
            {theme[0].toUpperCase() + theme.slice(1)}
          </button>
        ))}
      </div>
      <h3>Editions & delivery</h3>
      {field("preferredLanguage", "Language", ["en", "de", "fr", "es"])}
      {field("preferredEbookFormat", "Ebooks", ["epub", "pdf"])}
      {field("preferredAudioFormat", "Audiobooks", ["m4b", "mp3"])}
      {field("method", "Kindle preview", methods)}
      <h3>Try the demo</h3>
      <label className="setting">
        Fail next download
        <input
          type="checkbox"
          checked={state.failNext === "download"}
          onChange={(e) =>
            state.simulate(e.target.checked ? "download" : undefined)
          }
        />
      </label>
      <label className="setting">
        Fail next Kindle preview
        <input
          type="checkbox"
          checked={state.failNext === "send"}
          onChange={(e) =>
            state.simulate(e.target.checked ? "send" : undefined)
          }
        />
      </label>
      <button
        className="line"
        onClick={() => {
          try {
            sessionStorage.removeItem("folio.demo.unresolved");
            localStorage.removeItem("folio.demo.v2");
            localStorage.removeItem("folio.library.sort");
          } catch {}
          history.replaceState(null, "", location.pathname);
          location.reload();
        }}
      >
        <RotateCcw />
        Reset demo
      </button>
      <a className="line" href="/tour.html">
        <Images />
        Screenshot tour
        <ChevronRight className="end" />
      </a>
      <button className="line" onClick={() => setPanel("help")}>
        <BookOpen />
        How to self-host
        <ChevronRight className="end" />
      </button>
      <button className="primary" onClick={() => setPanel(null)}>
        Done
      </button>
    </Sheet>
  );
}
export function Help() {
  return (
    <Sheet title="How to self-host">
      <p>
        Install the open-source edition on your own server with Docker Compose.
        Follow the setup guide to enable private HTTPS, then connect your
        read-only OPDS library.
      </p>
      <p>
        This demo previews the v2 design. The public source may differ from this
        preview.
      </p>
      <a
        className="primary"
        href="https://github.com/linne/folio#self-host-with-docker"
        target="_blank"
        rel="noopener noreferrer"
      >
        Open installation guide
      </a>
    </Sheet>
  );
}
