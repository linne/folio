import { request } from "node:http";
import type { Providers } from "./providers.ts";
import { Fault } from "./security.ts";

export function call<T>(
  socketPath: string | Providers,
  path: string,
  data: unknown = {},
  signal?: AbortSignal,
): Promise<T> {
  const timeout = AbortSignal.timeout(
    path === "submit" ? 175000 : path === "search" ? 105000 : 40000,
  );
  const deadline = signal ? AbortSignal.any([signal, timeout]) : timeout;
  if (typeof socketPath !== "string") {
    return socketPath
      .call(path, data, deadline)
      .then((result) => result as T)
      .catch(() => {
        throw new Fault("The library service is unavailable.", 503);
      });
  }
  return new Promise((resolve, reject) => {
    const body = Buffer.from(JSON.stringify(data));
    const req = request(
      {
        socketPath,
        method: "POST",
        path: "/" + path,
        agent: false,
        signal: deadline,
        headers: {
          "content-type": "application/json",
          "content-length": body.length,
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("error", reject);
        res.on("data", (chunk) => {
          size += chunk.length;
          if (size > 32 * 1024 * 1024)
            return res.destroy(new Error("Size limit"));
          chunks.push(chunk);
        });
        res.on("end", () => {
          try {
            if (res.statusCode !== 200) throw Error();
            const raw = Buffer.concat(chunks),
              type = res.headers["content-type"] || "";
            if (
              path === "cover" &&
              ["image/jpeg", "image/png", "image/webp"].includes(type)
            )
              return resolve({ type, data: raw } as T);
            if (type !== "application/json") throw Error();
            resolve(JSON.parse(raw.toString()));
          } catch {
            reject(new Fault("The library service is unavailable.", 503));
          }
        });
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}
