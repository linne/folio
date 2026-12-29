import type { Book, DeliveryIssue } from "../shared/model";
export type Status = {
  connected: boolean;
  managed?: boolean;
  deliveryIssues?: DeliveryIssue[];
  integrations?: boolean;
  opdsUrl: string;
  catalogName: string;
  newest: boolean;
  scanning: boolean;
  checked: number;
  count: number;
  revision: string;
  error: string;
  warning: string;
  mail?: string;
  storefront: string;
  preferMail: boolean;
  importCount: number;
  lookupCount: number;
};
export type Session = Status & { csrf: string; expires: number };
export type Preview = {
  id: string;
  added: number;
  removed: number;
  changed: number;
  conflict: number;
  unmatched: number;
  sample: Book[];
  total: number;
  rated: number;
};
let csrf = "";
export function setToken(value: string) {
  csrf = value;
}
export class RequestError extends Error {
  status = 0;
}
export async function request(
  url: string,
  method = "GET",
  data?: unknown,
  signal?: AbortSignal,
) {
  const r = await fetch(url, {
    method,
    cache: "no-store",
    signal,
    headers:
      method === "GET"
        ? {}
        : {
            ...(data === undefined
              ? {}
              : { "Content-Type": "application/json" }),
            "X-Folio-Token": csrf,
          },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  if (!r.ok) {
    if (r.status === 401 && url !== "/api/session")
      window.dispatchEvent(new Event("folio-locked"));
    const e = new RequestError(
      (await r.json().catch(() => null))?.message ||
        "Couldn’t reach Folio. Try again.",
    );
    e.status = r.status;
    throw e;
  }
  return r;
}
export async function api<T>(
  path: string,
  method = "GET",
  data?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  return (await request("/api/" + path, method, data, signal)).json();
}
export function message(e: unknown) {
  return e instanceof RequestError
    ? e.message
    : "Can’t reach Folio. Check Wi-Fi or VPN.";
}
