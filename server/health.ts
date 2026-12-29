import { readFileSync } from "node:fs";
import { call } from "./bridge.ts";
import { readPage } from "./catalog.ts";
import { verifyMail } from "./mail.ts";
import { Fault } from "./security.ts";
import type { LibraryIndex } from "./index.ts";
import type { Integrations } from "./integrations.ts";

export const version: string = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
).version;
const services = [
  "calibre_web",
  "audiobookshelf",
  "shelfmark",
  "kindle_delivery",
] as const;
type Service = (typeof services)[number];
type Result = { status: "ok" | "unconfigured" | "error"; reason?: string };
const missing: Result = { status: "unconfigured" };
const ok: Result = { status: "ok" };
const error = (reason: string): Result => ({ status: "error", reason });

export function unavailable() {
  const reason = "core_unavailable";
  return {
    status: "degraded",
    version,
    reason,
    integrations: Object.fromEntries(services.map((k) => [k, error(reason)])),
  };
}

export function diagnostics(lib: LibraryIndex, integrations?: Integrations) {
  // Health checks are local and bounded. Only an authenticated owner can
  // explicitly probe an upstream. Never return raw errors, URLs or IDs.
  const checks = new Map<Service, { until: number; result: Result }>();
  function configured(kind: Service) {
    switch (kind) {
      case "calibre_web":
        return !!lib.value("connection", "");
      case "audiobookshelf":
        return !!integrations?.capabilities.audio;
      case "shelfmark":
        return !!integrations?.capabilities.find;
      case "kindle_delivery":
        return !!lib.c.mail;
    }
  }
  function summary(kind: Service): Result {
    if (!configured(kind))
      return kind === "calibre_web" && lib.value("bootstrapError", false)
        ? error("connection_failed")
        : missing;
    const check = checks.get(kind);
    if (check && check.until > Date.now()) return check.result;
    const key =
      kind === "calibre_web"
        ? "error"
        : kind === "audiobookshelf"
          ? "audioError"
          : kind === "shelfmark"
            ? "shelfError"
            : null;
    return key && lib.value(key, false) ? error("sync_failed") : ok;
  }
  function health() {
    lib.db.prepare("SELECT 1 FROM kv LIMIT 1").get();
    const integrations = Object.fromEntries(
      services.map((k) => [k, summary(k)]),
    );
    const degraded =
      integrations.calibre_web.status !== "ok" ||
      Object.values(integrations).some((x) => x.status === "error");
    return { status: degraded ? "degraded" : "ok", version, integrations };
  }
  async function test(name: string): Promise<Result> {
    const kind = name as Service;
    if (!services.includes(kind)) throw new Fault("Unknown integration.", 404);
    if (!configured(kind)) return missing;
    const scope = lib.controller.signal;
    const signal = AbortSignal.any([scope, AbortSignal.timeout(12000)]);
    let result = ok;
    try {
      if (kind === "calibre_web") {
        const { branch, cred } = lib.connection;
        await readPage(lib.c, cred, branch, signal);
      } else if (kind === "kindle_delivery") await verifyMail(lib);
      else if (typeof lib.c.relay === "object")
        await lib.c.relay.probe(kind, signal);
      else {
        const response = await call(
          lib.c.relay!,
          kind === "audiobookshelf" ? "audio" : "activity",
          {},
          signal,
        );
        if (!Array.isArray(response)) throw Error();
      }
    } catch (e) {
      const code = (e as { code?: string })?.code;
      result = error(
        code === "EAUTH" ||
          (e instanceof Error &&
            /credentials|password|denied access/i.test(e.message))
          ? "invalid_credentials"
          : signal.aborted || code === "ETIMEDOUT"
            ? "timeout"
            : "unreachable",
      );
    }
    if (!scope.aborted) checks.set(kind, { until: Date.now() + 60000, result });
    return result;
  }
  return { health, test, clear: () => checks.clear() };
}
