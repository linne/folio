import { once } from "node:events";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { setup } from "./support.ts";
import { buildApp } from "../server/app.ts";
import { hash, type Config } from "../server/security.ts";
import type { Edition } from "../client/private/types.ts";

export async function integrated(options: Partial<Config> = {}) {
  const f = await setup(),
    at = Date.now();
  const items = [
    {
      key: "audio-01",
      added: at,
      album: "album-1",
      title: "Drift Atlas",
      author: "Luca Serrat",
      narrator: "Noa Clarke",
      duration: 37486,
      summary:
        "After the last ferry leaves, a young lighthouse keeper finds a message hidden in the logbook.",
      cover: true,
    },
    {
      key: "audio-02",
      added: at - 1000,
      album: "album-2",
      title: "Night Ferries",
      author: "Nina Pare",
      narrator: "Rowan Ford",
      duration: 17300,
      summary: "",
      cover: true,
    },
  ];
  const rows: Edition[] = ["epub", "pdf", "m4b", "mp3"].map((format, i) => ({
    title: "Tide of Glass",
    media: i < 2 ? "ebook" : "audiobook",
    id: hash("release" + i),
    author: "Tessa Stone",
    format,
    source: i === 3 ? "AudiobookBay" : "Prowlarr",
    language: "en",
    size: i < 2 ? 2130000 : 624000000,
    handle: "opaque-" + i,
    free: i === 0,
  }));
  const sim = {
    items,
    rows,
    fail: false,
    lose: false,
    submits: 0,
    requests: [] as string[],
    activity: [
      {
        ...rows[0],
        title: "The Oriole Letters",
        author: "Rowan Banks",
        id: hash("external"),
        state: "downloading",
        progress: 63,
        at: at / 1000,
      },
      {
        ...rows[2],
        id: hash("external2"),
        state: "complete",
        title: items[0].title,
        author: items[0].author,
        at: at / 1000 - 560,
      },
      {
        ...rows[2],
        id: hash("external3"),
        state: "error",
        title: "Maps of the Valley",
        author: "Aila Nash",
        at: at / 1000 - 3100,
      },
    ],
  };
  const relay = createServer(async (req, res) => {
    let data = "";
    for await (const chunk of req) data += chunk;
    sim.requests.push(req.url!);
    const body = JSON.parse(data);
    if (sim.fail || req.method !== "POST") {
      res.writeHead(503);
      res.end();
      return;
    }
    if (req.url === "/cover") {
      res.writeHead(200, { "content-type": "image/png" });
      res.end(
        readFileSync(
          "demo-data/covers/cover-" +
            (body.id === "audio-01" ? "07" : "10") +
            ".png",
        ),
      );
      return;
    }
    let response: unknown;
    if (req.url === "/audio") response = sim.items;
    if (req.url === "/search") response = { rows: sim.rows, partial: false };
    if (req.url === "/activity") response = sim.activity;
    if (req.url === "/submit") {
      sim.submits++;
      if (sim.lose) {
        res.destroy();
        return;
      }
      const row = sim.rows.find((x) => x.handle === body.handle)!;
      sim.activity.unshift({
        ...row,
        at: Date.now() / 1000,
        state: "queued",
        progress: 0,
      });
      response = { queued: true };
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(response));
  });
  Object.assign(f.config, options);
  f.config.relay = join(f.dir, "r.sock");
  relay.listen(f.config.relay);
  await once(relay, "listening");
  const { app, lib, integrations } = await buildApp(f.config);
  await lib.connect({ url: f.config.pin + "/opds" });
  await lib.job;
  await integrations!.audio.sync(true);
  integrations!.tick(true);
  return {
    app,
    lib,
    manager: integrations!,
    sim,
    f,
    close: async () => {
      await app.close();
      relay.close();
      f.close();
    },
  };
}
