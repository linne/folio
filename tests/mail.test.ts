import test from "node:test";
import assert from "node:assert/strict";
import { SMTPServer } from "smtp-server";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import { freePort, setup } from "./support.ts";
import { LibraryIndex } from "../server/index.ts";
import { send, status } from "../server/mail.ts";
import { createServer } from "node:net";

test("D3 D4 SMTP sink, duplicate requests, encoded limit, rejection, disconnect and crash", async (t) => {
  const f = await setup();
  const port = await freePort();
  f.config.mail = {
    host: "127.0.0.1",
    port,
    to: "sample@kindle.invalid",
    from: "test@example.invalid",
    max: 25000000,
  };
  let count = 0,
    message = "",
    reject = false;
  const sink = new SMTPServer({
    disabledCommands: ["AUTH", "STARTTLS"],
    logger: false,
    hideSTARTTLS: true,
    onData(stream, session, done) {
      ++count;
      stream.on("data", (x) => (message += x.toString()));
      stream.on("end", () =>
        done(
          reject
            ? Object.assign(Error("Rejected"), { responseCode: 550 })
            : null,
          "Captured",
        ),
      );
    },
  });
  await new Promise<void>((resolve) => sink.listen(port, "127.0.0.1", resolve));
  let lib = new LibraryIndex(f.config);
  t.after(() => {
    sink.close();
    lib.db.close();
    f.close();
  });
  await lib.connect({ url: f.config.pin });
  await lib.job;
  function intent(i = 0) {
    const b = lib.page().books[i],
      format = lib
        .public(lib.book(b.id), b.id, true)
        .formats[0].file.split("/")
        .at(-1)!;
    return { intent: randomUUID(), book: b.id, format, confirm: true };
  }
  const a = intent();
  const [sent, repeated] = await Promise.all([send(lib, a), send(lib, a)]);
  assert.equal(sent.state, "accepted");
  assert.equal(repeated.state, "submitting");
  assert.equal((await send(lib, a)).state, "accepted");
  assert.equal(count, 1);
  await assert.rejects(send(lib, intent()), /already/);
  await assert.rejects(send(lib, { ...a, format: "another" }), /different/);
  assert(message.includes("application/epub+zip"));
  assert(
    message
      .replace(/\s/g, "")
      .includes(
        fs.readFileSync("fixtures/files/book-01.epub").toString("base64"),
      ),
  );
  reject = true;
  assert.equal((await send(lib, intent(1))).state, "failed");
  assert.equal(count, 2);
  f.config.mail.max = 2100;
  await assert.rejects(send(lib, intent(2)), /encoded|large/);
  assert.equal(count, 2);
  f.config.mail.max = 25000000;
  f.scenario("file-html");
  await assert.rejects(send(lib, intent(3)));
  assert.equal(count, 2);
  f.scenario("ok");
  const lost = createServer((s) => {
    s.write("220 local ESMTP\r\n");
    let data = false;
    s.on("data", (chunk) => {
      const msg = chunk.toString();
      if (data) {
        if (msg.includes("\r\n.\r\n")) s.destroy();
      } else if (msg.startsWith("DATA")) {
        data = true;
        s.write("354 send\r\n");
      } else s.write("250 OK\r\n");
    });
  });
  f.config.mail.port = await freePort();
  lost.listen(f.config.mail.port, "127.0.0.1");
  t.after(() => {
    lost.close();
  });
  const unknown = intent(4);
  assert.equal((await send(lib, unknown)).state, "unknown");
  lib.db
    .prepare("INSERT INTO attempts VALUES('crash','other','submitting',?)")
    .run(Date.now());
  lib.db.close();
  lib = new LibraryIndex(f.config);
  assert.equal(status(lib, "crash").state, "unknown");
  assert.equal((await send(lib, unknown)).state, "unknown");
});
