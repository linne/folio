import { useEffect, useState, type FormEvent } from "react";
import { Eye, EyeOff } from "lucide-react";
import { Brand } from "../shared/ui";
import { api, message, type Status, type Session } from "./api";

type LoginInfo = { url?: string; setup?: boolean; managed?: boolean };
type Choices = { choices: { id: string; title: string }[]; depth: number };
type Mode =
  | {
      kind: "session";
      done: (s: Session) => void;
      info: LoginInfo;
      toggle?: () => void;
    }
  | {
      kind: "connection";
      done: (s: Status) => void;
      info: LoginInfo;
      toggle?: undefined;
    };

export function SignIn({ done }: { done: (s: Session) => void }) {
  const [info, setInfo] = useState<LoginInfo>();
  const [useKey, setUseKey] = useState(false);
  useEffect(() => {
    let active = true;
    api<LoginInfo>("sign-in").then(
      (value) => {
        if (active) setInfo(value);
      },
      () => {
        if (active) setInfo({});
      },
    );
    return () => {
      active = false;
    };
  }, []);
  if (!info)
    return (
      <p role="status" className="problem">
        Opening Folio…
      </p>
    );
  return (
    <Login
      key={useKey ? "key" : "catalog"}
      kind="session"
      info={useKey ? {} : info}
      done={done}
      toggle={info.url ? () => setUseKey(!useKey) : undefined}
    />
  );
}

export function Connect({
  active,
  done,
}: {
  active: Status;
  done: (s: Status) => void;
}) {
  return (
    <Login
      kind="connection"
      info={{ url: active.opdsUrl, setup: true, managed: active.managed }}
      done={done}
    />
  );
}

function Login({ kind, done, info, toggle }: Mode) {
  const [error, fail] = useState("");
  const [busy, setBusy] = useState(false);
  const [visible, show] = useState(false);
  const [options, choose] = useState<Choices["choices"]>([]);
  const [branch, setBranch] = useState<string[]>([]);
  const direct = kind === "session" && !!info.url;
  const setup = !!info.setup;
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const data = Object.fromEntries(new FormData(e.currentTarget));
    const path = data.branch ? [...branch, String(data.branch)] : branch;
    fail("");
    setBusy(true);
    try {
      const result = await api<Session | Choices>(
        kind,
        "POST",
        info.url ? { ...data, url: data.url ?? info.url, choices: path } : data,
      );
      if ("choices" in result) {
        choose(result.choices);
        setBranch(path.slice(0, result.depth));
      } else done(result);
    } catch (e) {
      fail(message(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="screen">
      <form
        onSubmit={submit}
        className="entry"
        autoComplete="off"
        method="post"
      >
        <Brand />
        <h1>
          {setup
            ? "Connect Calibre"
            : info.url
              ? "Sign in to Folio"
              : "Unlock Folio"}
        </h1>
        <p>
          {info.url
            ? direct
              ? "Sign in with your Calibre-Web account."
              : "Add your library using its OPDS address."
            : "Enter the owner key for this private library."}
        </p>
        {info.url ? (
          <>
            {setup && (
              <>
                <label>
                  Catalog name
                  <input
                    name="name"
                    defaultValue="Calibre"
                    required
                    maxLength={80}
                    enterKeyHint="next"
                  />
                </label>
                <label>
                  OPDS URL
                  <input
                    name="url"
                    type="url"
                    required
                    defaultValue={info.url}
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    enterKeyHint="next"
                  />
                </label>
              </>
            )}
            {info.managed ? (
              <p>Calibre sign-in is managed on your server.</p>
            ) : (
              <>
                <label>
                  Username
                  {!direct && <span className="optional"> (optional)</span>}
                  <input
                    name="username"
                    autoComplete="off"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    required={direct}
                    maxLength={256}
                    enterKeyHint="next"
                  />
                </label>
                <div className="secret">
                  <label htmlFor="catalog-password">
                    Password
                    {!direct && <span className="optional"> (optional)</span>}
                  </label>
                  <div className="password">
                    <input
                      id="catalog-password"
                      name="password"
                      autoComplete="off"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      required={direct}
                      maxLength={1024}
                      enterKeyHint="go"
                      type={visible ? "text" : "password"}
                    />
                    <button
                      type="button"
                      className="icon"
                      aria-label={visible ? "Hide password" : "Show password"}
                      onClick={() => show(!visible)}
                    >
                      {visible ? <EyeOff /> : <Eye />}
                    </button>
                  </div>
                </div>
              </>
            )}
            {options.length > 0 && (
              <label>
                Choose a complete library
                <select
                  key={branch.length}
                  name="branch"
                  required
                  defaultValue=""
                >
                  <option value="" disabled>
                    Select library
                  </option>
                  {options.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </>
        ) : (
          <label>
            Owner key
            <input
              type="password"
              name="key"
              autoComplete="current-password"
              required
            />
          </label>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button className="primary" disabled={busy}>
          {setup
            ? busy
              ? "Connecting…"
              : "Connect"
            : direct
              ? busy
                ? "Signing in…"
                : "Sign in"
              : busy
                ? "Unlocking…"
                : "Unlock"}
        </button>
        {toggle && (
          <button
            type="button"
            className="link alternate"
            onClick={toggle}
            disabled={busy}
          >
            {direct ? "Use owner key instead" : "Use Calibre sign-in"}
          </button>
        )}
      </form>
    </main>
  );
}
