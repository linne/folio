import { spawn } from "node:child_process";
import { Fault, scoped, type Config } from "./security.ts";

export type Credentials = {
  user: string;
  pass: string;
  mode?: "basic" | "digest";
};
export type Payload = {
  url: string;
  headers: Headers;
  bytes: AsyncGenerator<Buffer>;
  stop: () => void;
};
export const MAX_SHARE = 24 * 1024 * 1024;
export async function readAll(p: Payload, max: number) {
  const parts: Buffer[] = [];
  let n = 0;
  try {
    if (Number(p.headers.get("content-length")) > max)
      throw new Fault("This file exceeds the size limit.", 413);
    for await (const chunk of p.bytes) {
      n += chunk.length;
      if (n > max) throw new Fault("This file exceeds the size limit.", 413);
      parts.push(chunk);
    }
    return Buffer.concat(parts, n);
  } finally {
    p.stop();
  }
}
// curl handles Digest, TLS, and streaming. Configuration flows over stdin, never process arguments.
// Redirects are handled here to enforce the same origin and mount on every hop.
export async function get(
  c: Config,
  cred: Credentials,
  path: string,
  signal: AbortSignal,
  asset = false,
  hops = 0,
  login = false,
): Promise<Payload> {
  signal.throwIfAborted();
  const url = scoped(c.pin, path),
    u = new URL(url);
  if (hops > 4) throw new Fault("Too many redirects from Calibre.");
  const args = [
    "-q",
    "--config",
    "-",
    "--globoff",
    "--noproxy",
    "*",
    "--proto",
    "=http,https",
    "--silent",
    "--include",
    "--connect-timeout",
    "7",
    "--max-time",
    asset ? "180" : "15",
    "--http1.1",
    "--resolve",
    u.hostname +
      ":" +
      (u.port || (u.protocol === "https:" ? "443" : "80")) +
      ":" +
      c.ip,
  ];
  if (c.socket) args.push("--unix-socket", c.socket);
  let input = "url = " + JSON.stringify(url) + "\n";
  if (cred.user && cred.mode) {
    if (
      cred.mode === "basic" &&
      u.protocol !== "https:" &&
      !(c.sandbox && u.hostname === "127.0.0.1")
    )
      throw new Fault(
        "Basic sign-in requires a trusted HTTPS Calibre address.",
      );
    if (/[:\x00-\x1f]/.test(cred.user) || /[\x00-\x1f]/.test(cred.pass))
      throw new Fault("Invalid sign-in characters.");
    args.push(cred.mode === "basic" ? "--basic" : "--digest");
    input += "user = " + JSON.stringify(cred.user + ":" + cred.pass) + "\n";
  }
  const proc = spawn("curl", args, {
    stdio: ["pipe", "pipe", "ignore"],
    env: { PATH: process.env.PATH },
  });
  const done = new Promise<number>((resolve) => {
    proc.once("error", () => resolve(1));
    proc.once("close", (v) => resolve(v ?? 1));
  });
  proc.stdin.on("error", () => {});
  proc.stdin.end(input);
  const stop = () => {
    signal.removeEventListener("abort", stop);
    proc.stdout.destroy();
    if (proc.exitCode === null) proc.kill();
  };
  signal.addEventListener("abort", stop, { once: true });
  const it = proc.stdout[Symbol.asyncIterator]();
  const failed = async () => {
    const code = await done;
    if (code === 28) throw new Fault("Calibre timed out. Try again.", 504);
    if ([35, 51, 60, 77].includes(code))
      throw new Fault("Couldn’t verify Calibre’s HTTPS certificate.", 502);
    return new Fault(
      "Calibre closed the connection. Check the server and try again.",
      502,
    );
  };
  try {
    let buf: Buffer = Buffer.alloc(0),
      status = 0,
      headers = new Headers();
    for (let count = 0; count < 3; count++) {
      while (buf.indexOf("\r\n\r\n") < 0) {
        if (buf.length > 65536) throw new Fault("Invalid server response.");
        const part = await it.next();
        if (part.done) throw await failed();
        buf = Buffer.concat([buf, part.value]);
      }
      const idx = buf.indexOf("\r\n\r\n"),
        lines = buf.subarray(0, idx).toString("latin1").split("\r\n");
      buf = buf.subarray(idx + 4);
      status = Number(lines.shift()?.split(" ")[1]);
      headers = new Headers();
      for (const l of lines) {
        const i = l.indexOf(":");
        if (i > 0) headers.append(l.slice(0, i), l.slice(i + 1).trim());
      }
      if (
        (status === 401 && cred.mode === "digest" && count === 0) ||
        status === 100
      )
        continue;
      break;
    }
    if (status !== 200) {
      stop();
      if (status === 401 && cred.user && !cred.mode) {
        const methods = headers.get("www-authenticate") || "";
        if (/\bdigest\b/i.test(methods)) cred.mode = "digest";
        else if (/\bbasic\b/i.test(methods)) cred.mode = "basic";
        else throw new Fault("Calibre requires an unsupported sign-in method.");
        return await get(c, cred, url, signal, asset, hops + 1, login);
      }
      if (
        [301, 302, 303, 307, 308].includes(status) &&
        headers.has("location")
      ) {
        if (login && cred.mode)
          throw new Fault(
            "Calibre redirected the sign-in. Check the OPDS address.",
            502,
          );
        return get(
          c,
          cred,
          scoped(c.pin, headers.get("location")!, url),
          signal,
          asset,
          hops + 1,
          login,
        );
      }
      throw new Fault(
        status === 401
          ? "Check your Calibre username and password."
          : status === 403
            ? "Calibre denied access. Check download permissions."
            : status === 404
              ? "Calibre couldn’t find this resource. Check the OPDS address or refresh the library."
              : "Calibre is unavailable. Try again.",
        login && status === 401 ? 403 : 502,
      );
    }
    if (headers.get("content-type")?.includes("text/html"))
      throw new Fault(
        "Calibre returned a sign-in page. Check the address and credentials.",
        502,
      );
    async function* stream() {
      let length = 0;
      try {
        if (buf.length) {
          length += buf.length;
          yield buf;
        }
        for (;;) {
          const part = await it.next();
          if (part.done) break;
          length += part.value.length;
          yield part.value;
        }
        if (
          (await done) !== 0 ||
          (headers.has("content-length") &&
            Number(headers.get("content-length")) !== length)
        )
          throw await failed();
      } finally {
        stop();
      }
    }
    return { url, headers, bytes: stream(), stop };
  } catch (e) {
    stop();
    throw e;
  }
}
