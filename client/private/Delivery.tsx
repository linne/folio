import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, Download as Arrow, Share, Send } from "lucide-react";
import { Sheet, type DeliveryProps } from "../shared/ui";
import type { Format } from "../shared/model";
import { api, request, message, RequestError, type Status } from "./api";
export function Download({
  format,
  primary = false,
}: {
  format: Format;
  primary?: boolean;
}) {
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const stop = useRef<AbortController | null>(null);
  useEffect(() => {
    setError("");
    return () => stop.current?.abort();
  }, [format]);
  const name = format.format.toUpperCase();
  async function download() {
    setError("");
    setBusy(true);
    const controller = (stop.current = new AbortController());
    try {
      const r = await request(
        format.file + "?prepare=1",
        "GET",
        undefined,
        controller.signal,
      );
      const file = await r.blob();
      if (controller.signal.aborted) return;
      const link = document.createElement("a");
      link.href = URL.createObjectURL(file);
      link.download = decodeURIComponent(
        r.headers.get("x-folio-filename") || "Book." + format.format,
      );
      document.body.appendChild(link);
      link.click();
      link.remove();
      const revoke = () => {
        clearTimeout(timer);
        URL.revokeObjectURL(link.href);
        window.removeEventListener("folio-cleanup", revoke);
      };
      const timer = setTimeout(revoke, 30000);
      window.addEventListener("folio-cleanup", revoke, { once: true });
    } catch (e) {
      if (controller.signal.aborted) return;
      if (e instanceof RequestError && e.status === 413) {
        const a = document.createElement("a");
        a.href = format.file;
        a.download = "";
        a.click();
      } else setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {format.size && format.size > 24 * 1024 * 1024 ? (
        <a
          download
          className={primary ? "primary" : "link download"}
          href={format.file}
        >
          <Arrow size={19} />
          Download {name}
        </a>
      ) : (
        <button
          className={primary ? "primary" : "link download"}
          onClick={download}
          disabled={busy}
        >
          <Arrow size={19} />
          {busy
            ? "Preparing " + name + "…"
            : error
              ? "Retry download"
              : "Download " + name}
        </button>
      )}
    </>
  );
}
const outcomes: Record<string, string> = {
  accepted: "Email accepted. Check Kindle shortly.",
  failed: "Email was rejected or couldn’t be submitted. Check your settings.",
  unknown: "The result is unknown. Check Kindle before trying again.",
  submitting: "Submission is pending. Check Kindle before trying again.",
};
export function Delivery({
  status,
  ...props
}: DeliveryProps & { status: Status }) {
  const { book, format, close } = props;
  const name = format.format.toUpperCase();
  const possible =
    typeof navigator.share === "function" &&
    typeof navigator.canShare === "function" &&
    isSecureContext &&
    (format.size || 0) <= 24 * 1024 * 1024;
  const [mode, select] = useState(
    status.mail && (status.preferMail || !possible)
      ? "email"
      : possible
        ? "preparing"
        : "web",
  );
  const [file, setFile] = useState<File>(),
    [error, fail] = useState(""),
    [result, setResult] = useState("");
  const [intent] = useState(() => crypto.randomUUID()),
    sent = useRef(false);
  useEffect(() => {
    if (mode !== "preparing") return;
    const ctrl = new AbortController();
    (async () => {
      try {
        const res = await request(
          format.file + "?prepare=1",
          "GET",
          undefined,
          ctrl.signal,
        );
        const blob = await res.blob();
        if (ctrl.signal.aborted) return;
        if (blob.size > 24 * 1024 * 1024) {
          select("web");
          return;
        }
        const prepared = new File(
          [blob],
          decodeURIComponent(res.headers.get("x-folio-filename")!),
          { type: blob.type },
        );
        if (!navigator.canShare({ files: [prepared] })) {
          select("web");
          return;
        }
        setFile(prepared);
        select("share");
      } catch (e) {
        if (!ctrl.signal.aborted) {
          fail(message(e));
          select("failed");
        }
      }
    })();
    return () => ctrl.abort();
  }, [mode, format]);
  async function share() {
    if (!file) return;
    try {
      await navigator.share({ files: [file] });
      close();
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") close();
      else {
        fail("Sharing wasn’t available. Download the file to continue.");
        select("web");
      }
    }
  }
  async function submit() {
    if (sent.current) return;
    sent.current = true;
    select("sending");
    try {
      const r = await api<{ state: string }>("kindle/attempts", "POST", {
        intent,
        book: book.id,
        format: format.file.split("/").at(-1),
        confirm: true,
      });
      setResult(outcomes[r.state] || outcomes.unknown);
    } catch (e) {
      if (
        e instanceof RequestError &&
        [400, 403, 409, 413, 502].includes(e.status)
      )
        setResult(e.message);
      else {
        const r = await api<{ state: string }>(
          "kindle/attempts/" + intent,
        ).catch(() => null);
        setResult(outcomes[r?.state || "unknown"] || outcomes.unknown);
      }
    } finally {
      select("result");
    }
  }
  const mail = !!status.mail && !sent.current;
  return (
    <Sheet {...props}>
      {mode === "preparing" && (
        <>
          <h2 role="status">Preparing {name}…</h2>
          <button className="link" onClick={close}>
            Cancel
          </button>
        </>
      )}
      {mode === "failed" && (
        <>
          <h2>Couldn’t prepare {name}</h2>
          <p role="alert">{error}</p>
          <button
            className="primary"
            onClick={() => {
              fail("");
              select("preparing");
            }}
          >
            Retry
          </button>
        </>
      )}
      {mode === "share" && (
        <>
          <h2>Ready to share</h2>
          <p>
            Choose Kindle in the share sheet, then confirm in the Kindle app.
          </p>
          <button className="primary" onClick={share}>
            <Share size={20} />
            Share file
          </button>
        </>
      )}
      {mode === "email" && (
        <>
          <h2>Email to Kindle</h2>
          <p>
            Send this {name} to {status.mail} from your approved address?
          </p>
          <button className="primary" onClick={submit}>
            <Send size={20} />
            Send email
          </button>
          <button
            className="link"
            onClick={() => select(possible ? "preparing" : "web")}
          >
            {possible ? "Share file instead" : "Use Amazon’s website"}
          </button>
        </>
      )}
      {mode === "sending" && (
        <p role="status">
          Submitting email… Check Kindle before trying again if you leave.
        </p>
      )}
      {mode === "result" && (
        <>
          <h2>Email to Kindle</h2>
          <p role="status">{result}</p>
          <button className="primary" onClick={close}>
            Done
          </button>
        </>
      )}
      {mode === "web" && (
        <>
          <h2>Use Amazon’s website</h2>
          {error && <p>{error}</p>}
          <p>
            Download the {name}, then select it on Amazon’s Send to Kindle page.
            Choose Add to your library to keep it on your linked devices.
            {!format.size && " Files must be under 200 MB."}
          </p>
          <Download format={format} primary />
          <a
            className="link"
            target="_blank"
            rel="noopener noreferrer"
            href={"https://www.amazon." + status.storefront + "/sendtokindle"}
          >
            <ArrowUpRight />
            Open Send to Kindle
          </a>
        </>
      )}
      {mail && ["web", "share"].includes(mode) && (
        <button className="link" onClick={() => select("email")}>
          Email to Kindle
        </button>
      )}
      {["failed", "share", "email"].includes(mode) && (
        <Download format={format} />
      )}
    </Sheet>
  );
}
