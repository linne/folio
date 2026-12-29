import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  BookOpen,
  Headphones,
  Star,
  X,
  Check,
  ChevronRight,
} from "lucide-react";
import {
  scopes,
  mediaLabel,
  duration,
  byline,
  type Prefs,
  type Work,
  type Session,
  type Scope,
  type Volume,
  type Method,
  type Task,
} from "./domain";

export type Panel =
  "settings" | "sort" | "options" | "editions" | "activity" | "help" | null;
export const context = createContext<{
  prefs: Prefs;
  setPrefs: (patch: Partial<Prefs>) => void;
  state: Session;
  open: (v: Volume) => void;
  close: () => void;
  setPanel: (panel: Panel) => void;
  search: (q: string, scope?: Scope) => void;
  tell: (s: string) => void;
  get: (v: Volume, options?: import("./domain").StartOptions) => void;
  play: (v: Volume, method?: Method) => void;
  file: (v: Volume) => string;
  showActivity: () => void;
  chooseEdition: (v: Volume) => void;
  works: Work[];
} | null>(null);
export const useFolio = () => useContext(context)!;
export function Cover({
  v,
  square = v.kind === "audiobook",
  hero = false,
  children,
}: {
  v: Volume;
  square?: boolean;
  hero?: boolean;
  children?: ReactNode;
}) {
  const [missing, set] = useState<string>();
  return (
    <span
      className={
        "cover" + (square ? " square" : "") + (hero ? " hero-cover" : "")
      }
    >
      {!v.cover || missing === v.cover ? (
        <span aria-hidden="true" className="no-cover">
          <span className="clamp">{v.title}</span>
          {hero && <small>{byline(v)}</small>}
        </span>
      ) : (
        <img
          loading={hero ? "eager" : "lazy"}
          alt=""
          src={v.cover}
          onError={() => set(v.cover)}
          onLoad={(e) => {
            const img = e.currentTarget;
            if (!square && !hero) return;
            try {
              const c = document.createElement("canvas");
              c.width = 10;
              c.height = 10;
              const ctx = c.getContext("2d")!;
              ctx.drawImage(img, 0, 0, 10, 10);
              const color =
                "rgb(" +
                [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3).join(",") +
                ")";
              img.parentElement!.style.setProperty("--jacket", color);
              if (hero)
                img
                  .closest<HTMLElement>(".detail")
                  ?.style.setProperty("--jacket", color);
            } catch {}
          }}
        />
      )}
      {square && !children && (
        <span className="glyph">
          <Headphones size={13} />
        </span>
      )}
      {children}
    </span>
  );
}
export function Rating({ v }: { v: Volume }) {
  const { state } = useFolio();
  return v.rating == null ? null : (
    <span
      className="rating"
      aria-label={
        (state.live ? "Goodreads average " : "Sample rating ") +
        v.rating.toFixed(2) +
        " out of 5"
      }
    >
      <Star size={13} strokeWidth={0} fill="currentColor" />
      {v.rating.toFixed(2)}
    </span>
  );
}
export function Scopes({
  value,
  choose,
}: {
  value: Scope;
  choose: (scope: Scope) => void;
}) {
  const { state } = useFolio();
  return (
    <div className="filters" role="group" aria-label="Book type">
      {(Object.keys(scopes) as Scope[])
        .filter((s) => state.live?.audio !== false || s !== "audiobook")
        .map((k) => (
          <button key={k} aria-pressed={k === value} onClick={() => choose(k)}>
            {scopes[k]}
          </button>
        ))}
    </div>
  );
}
export function BookCard({
  v,
  audioView,
  dual,
  rail,
  showGet = false,
}: {
  v: Volume;
  audioView?: boolean;
  dual?: boolean;
  rail?: boolean;
  showGet?: boolean;
}) {
  const { open, state } = useFolio();
  const audio = v.kind === "audiobook",
    fresh = v.added && Date.now() - v.added < 86400000;
  const job = state.jobs.find((j) => j.volume.id === v.id);
  return (
    <button type="button" className="card" onClick={() => open(v)}>
      <span className="sr">{dual ? "Ebook and audiobook" : mediaLabel(v)}</span>
      <Cover v={v} square={audio || !!audioView}>
        {rail && v.added ? (
          <span className="owned">In Library</span>
        ) : rail && job ? (
          <span className="owned">
            {job.phase === "failed" ? "Try again" : "Adding…"}
          </span>
        ) : null}
        {(dual || audio) && (
          <span className="glyph">
            {dual && <BookOpen size={13} />}
            <Headphones size={13} />
            {audio && rail && !!v.duration && duration(v)}
          </span>
        )}
      </Cover>
      <span className="subtitle">
        <span className="cardname">
          {!!fresh && !rail && <i className="arrival-dot" />}
          {v.title}
        </span>
        <span className="author">{byline(v)}</span>
        {audio && (
          <span className="audio-byline">
            {[v.duration && duration(v), v.narrator]
              .filter(Boolean)
              .join(" · ")}
          </span>
        )}
        <Rating v={v} />
      </span>
      {showGet && <ChevronRight />}
    </button>
  );
}
export function Rail({ title, list }: { title: string; list: Volume[] }) {
  if (!list.length) return null;
  return (
    <section className="collection" aria-label={title}>
      <h2>{title}</h2>
      <div className="rail">
        {list.map((v) => (
          <BookCard key={v.id} v={v} audioView={v.kind === "audiobook"} rail />
        ))}
      </div>
    </section>
  );
}
export function Sheet({
  title,
  children,
  kind = "",
}: {
  title: string;
  children: ReactNode;
  kind?: string;
}) {
  const { setPanel } = useFolio();
  const ref = useRef<HTMLDialogElement>(null),
    start = useRef(0);
  useLayoutEffect(() => {
    const d = ref.current!;
    const before = document.activeElement as HTMLElement;
    d.showModal();
    return () => {
      d.close();
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
  }, []);
  const close = () => setPanel(null);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className={"sheet " + kind}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div>
        <header
          onTouchStart={(e) => (start.current = e.touches[0].clientY)}
          onTouchEnd={(e) => {
            if (e.changedTouches[0].clientY - start.current > 60) close();
          }}
        >
          <h2>{title}</h2>
          <button className="icon" aria-label="Close" onClick={close}>
            <X />
          </button>
        </header>
        <div className="sheet-body">{children}</div>
      </div>
    </dialog>
  );
}
export function Choice({
  label,
  on,
  choose,
  icon,
}: {
  label: string;
  on: boolean;
  choose: () => void;
  icon?: ReactNode;
}) {
  return (
    <button className="choice" aria-pressed={on} onClick={choose}>
      {icon}
      {label}
      {on && <Check className="end" />}
    </button>
  );
}
export function Ring({ job }: { job: Task }) {
  return (
    <svg className={"ring " + job.phase} viewBox="0 0 32 32" aria-hidden="true">
      <circle cx="16" cy="16" r="13" pathLength="100" />
      <circle
        cx="16"
        cy="16"
        r="13"
        pathLength="100"
        strokeDasharray={
          (job.phase === "downloading" ? job.progress : 24) + " 100"
        }
      />
    </svg>
  );
}
