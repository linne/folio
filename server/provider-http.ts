import { readFileSync } from "node:fs";

// Only operator-supplied service roots are trusted. API routes below are fixed.
// No browser or release data can supply a request URL, headers or redirects.
export class Service {
  #root: string;
  #key: string;
  constructor(
    url: string,
    keyFile: string,
    allowHttp: boolean,
    inline?: string,
  ) {
    try {
      const u = new URL(url);
      if (
        !(u.protocol === "https:" || (allowHttp && u.protocol === "http:")) ||
        u.username ||
        u.password ||
        u.search ||
        u.hash ||
        /[\\%\s]/.test(url) ||
        u.pathname.includes("//")
      )
        throw Error();
      this.#root = u.href.replace(/\/+$/, "").replace(/\/api$/, "") + "/api/";
      this.#key =
        (keyFile && readFileSync(keyFile, "utf8").trim()) || inline || "";
      if (!/^[\x21-\x7e]{8,4096}$/.test(this.#key)) throw Error();
    } catch {
      throw Error("Check the provider URL, HTTPS and mounted token file.");
    }
  }

  async #get(path: string, signal: AbortSignal, max: number, body?: unknown) {
    const res = await fetch(this.#root + path, {
      method: body ? "POST" : "GET",
      redirect: "error",
      signal,
      credentials: "omit",
      headers: {
        authorization: "Bearer " + this.#key,
        ...(body ? { "content-type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (
      !res.ok ||
      !res.body ||
      Number(res.headers.get("content-length")) > max
    ) {
      await res.body?.cancel();
      throw Error(
        [401, 403].includes(res.status) ? "credentials" : "unreachable",
      );
    }
    let size = 0;
    const pieces = [];
    for await (const chunk of res.body) {
      size += chunk.length;
      if (size > max) throw Error("Provider response too large.");
      pieces.push(chunk);
    }
    return {
      type: res.headers.get("content-type")?.split(";")[0],
      data: Buffer.concat(pieces),
    };
  }

  async json(path: string, signal: AbortSignal, body?: unknown) {
    const { type, data } = await this.#get(path, signal, 8 * 1024 * 1024, body);
    if (type !== "application/json") throw Error("Expected provider JSON.");
    return JSON.parse(data.toString());
  }

  async cover(id: string, signal: AbortSignal) {
    if (!validId(id)) throw Error();
    const result = await this.#get(
      "items/" + id + "/cover?width=540&format=webp",
      signal,
      4000000,
    );
    const { type, data } = result;
    if (!(
      (type === "image/jpeg" && data.readUInt16BE(0) === 0xffd8) ||
      (type === "image/png" &&
        data.toString("hex", 0, 8) === "89504e470d0a1a0a") ||
      (type === "image/webp" &&
        data.toString("ascii", 0, 4) === "RIFF" &&
        data.toString("ascii", 8, 12) === "WEBP")
    ))
      throw Error("Invalid provider image.");
    return result;
  }
}

export const validId = (id: unknown): id is string =>
  typeof id === "string" && /^[\w-]{1,128}$/.test(id);
export function plain(v: unknown, max = 300) {
  return typeof v === "string"
    ? v
        .slice(0, max * 3)
        .replace(/<[^>]*>|[\x00-\x1f\x7f]/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, max)
    : "";
}
