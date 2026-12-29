import {
  createHash,
  randomBytes,
  createCipheriv,
  createDecipheriv,
} from "node:crypto";
import { configuredRelay, type Providers } from "./providers.ts";
import { readFileSync } from "node:fs";
import { lookup } from "node:dns/promises";
import { isIPv4 } from "node:net";
export class Fault extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}
export const hash = (s: string) => createHash("sha256").update(s).digest("hex");
export const token = () => randomBytes(32).toString("base64url");
export const file = (path: string) => readFileSync(path, "utf8").trim();
export function apiShKeyFromFile(path: string) {
  const secret = file(path);
  if (!/^ash_live_[A-Za-z0-9_-]{8,256}$/.test(secret))
    throw Error("Check the API.SH key file.");
  return secret;
}
export const errorText = (e: unknown) =>
  e instanceof Fault
    ? e.message
    : "Can’t reach Calibre. Check its address and try again.";
export function seal(key: Buffer, value: unknown) {
  const iv = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", key, iv);
  return Buffer.concat([
    iv,
    cipher.update(JSON.stringify(value)),
    cipher.final(),
    cipher.getAuthTag(),
  ]).toString("base64");
}
export function unseal(key: Buffer, box: string) {
  const b = Buffer.from(box, "base64"),
    dec = createDecipheriv("aes-256-gcm", key, b.subarray(0, 12));
  dec.setAuthTag(b.subarray(-16));
  return JSON.parse(
    Buffer.concat([dec.update(b.subarray(12, -16)), dec.final()]).toString(),
  );
}
function checkUrl(url: URL) {
  if (
    !["https:", "http:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.hash ||
    /%(25|2f|5c|00|0d|0a|2e)/i.test(url.pathname) ||
    url.pathname.includes("//")
  )
    throw new Fault("Calibre returned an unsafe link.");
}
export function base(raw: string) {
  const u = new URL(raw);
  checkUrl(u);
  if (u.search) throw new Fault("Use a server address without parameters.");
  return u.href.replace(/\/+$/, "").replace(/\/opds$/, "");
}
export function scoped(pin: string, link: string, from = pin + "/") {
  if (!link || /[\\\r\n\0]/.test(link) || link.length > 8192)
    throw new Fault("Invalid catalog link.");
  const u = new URL(link, from);
  checkUrl(u);
  if (!(u.href === pin || u.href.startsWith(pin + "/")))
    throw new Fault("A link is outside the configured Calibre server.");
  return u.href;
}
export type Config = {
  origin: string;
  owner: string;
  key: Buffer;
  pin: string;
  opdsAlias?: string;
  loginUser?: string;
  ip: string;
  socket?: string;
  relay?: string | Providers;
  metadata?: string;
  apiShKey?: string;
  store: string;
  sessionSeconds: number;
  sandbox?: boolean;
  mail?: {
    host: string;
    port: number;
    user?: string;
    pass?: string;
    from: string;
    to: string;
    max: number;
  };
  storefront: string;
};
export async function config(env = process.env): Promise<Config> {
  function need(name: string) {
    const value = env[name];
    if (!value) throw Error("Missing " + name);
    return value;
  }
  const pin = base(need("CALIBRE_BASE_URL")),
    origin = new URL(need("FOLIO_ORIGIN"));
  if (origin.protocol !== "https:" || origin.origin !== env.FOLIO_ORIGIN)
    throw Error("FOLIO_ORIGIN must be a bare HTTPS origin");
  const host = new URL(pin).hostname,
    socket = env.CALIBRE_SOCKET || undefined;
  const ip = socket
    ? "127.0.0.1"
    : env.CALIBRE_IP || (await lookup(host, { family: 4 })).address;
  if (
    !isIPv4(ip) ||
    /^(0\.|169\.254\.|(22[4-9]|23\d|24\d|25\d)\.)/.test(ip) ||
    (isIPv4(host) && host !== ip)
  )
    throw Error("Invalid Calibre IPv4 destination");
  const owner = file(need("FOLIO_OWNER_KEY_FILE")),
    key = Buffer.from(file(need("FOLIO_DATA_KEY_FILE")), "hex");
  if (owner.length < 32 || key.length !== 32 || owner === key.toString("hex"))
    throw Error("Use separate generated Folio keys");
  const store = env.FOLIO_DB || "/data/folio.sqlite",
    sessionSeconds = Number(env.FOLIO_SESSION_DAYS || 30) * 86400;
  if (
    !Number.isInteger(sessionSeconds) ||
    sessionSeconds < 86400 ||
    sessionSeconds > 90 * 86400
  )
    throw Error("Choose a session lifetime of 1–90 days");
  const storefront = env.AMAZON_STORE || "com";
  if (
    ![
      "com",
      "co.uk",
      "de",
      "fr",
      "es",
      "it",
      "co.jp",
      "ca",
      "com.au",
      "in",
      "com.br",
      "com.mx",
    ].includes(storefront)
  )
    throw Error("Unknown Amazon store");
  const c: Config = {
    pin,
    origin: origin.origin,
    ip,
    socket,
    owner,
    key,
    store,
    sessionSeconds,
    storefront,
    relay: configuredRelay(env),
    metadata: env.CALIBRE_METADATA_FILE,
  };
  // An explicitly configured address can label the local bridge. It is
  // never used to route a request or to select a different upstream.
  if (env.CALIBRE_OPDS_ALIAS) c.opdsAlias = base(env.CALIBRE_OPDS_ALIAS);
  if (env.FOLIO_APISH_KEY_FILE)
    c.apiShKey = apiShKeyFromFile(env.FOLIO_APISH_KEY_FILE);
  if (env.FOLIO_OPDS_LOGIN_USER_FILE) {
    const user = file(env.FOLIO_OPDS_LOGIN_USER_FILE);
    if (
      !user ||
      user.length > 256 ||
      /[:\x00-\x1f]/.test(user) ||
      !pin.startsWith("https://")
    )
      throw Error(
        "Direct sign-in needs one account and a verified HTTPS upstream",
      );
    c.loginUser = user;
  }
  if (env.KINDLE_TO) {
    const from = need("SMTP_FROM"),
      to = need("KINDLE_TO"),
      max = Math.min(Number(env.SMTP_MAX_MESSAGE_BYTES || 25000000), 50000000);
    if (
      ![from, to].every((v) => /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+$/.test(v)) ||
      !/@(?:free\.)?kindle\.[a-z.]+$/i.test(to) ||
      !Number.isSafeInteger(max) ||
      max < 1024
    )
      throw Error("Invalid mail settings");
    c.mail = {
      from,
      to,
      max,
      host: need("SMTP_HOST"),
      port: Number(env.SMTP_PORT || 587),
      user: env.SMTP_USERNAME,
      pass: env.SMTP_USERNAME ? file(need("SMTP_PASSWORD_FILE")) : undefined,
    };
  }
  return c;
}
