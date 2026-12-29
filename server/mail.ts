import nodemailer from "nodemailer";
import Composer from "nodemailer/lib/mail-composer/index.js";
import { original } from "./files.ts";
import { hash, Fault } from "./security.ts";
import type { LibraryIndex } from "./index.ts";

function mailTransport(c: LibraryIndex["c"]) {
  const m = c.mail!;
  const sink = c.sandbox && m.host === "127.0.0.1";
  return nodemailer.createTransport({
    host: m.host,
    port: m.port,
    secure: m.port === 465,
    requireTLS: !sink,
    ignoreTLS: !!sink,
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 30000,
    auth: m.user ? { user: m.user, pass: m.pass } : undefined,
    disableFileAccess: true,
    disableUrlAccess: true,
    logger: false,
    debug: false,
  });
}
export async function verifyMail(lib: LibraryIndex) {
  const transport = mailTransport(lib.c);
  try {
    await transport.verify();
  } finally {
    transport.close();
  }
}

export function status(lib: LibraryIndex, intent: string) {
  const row = lib.db
    .prepare("SELECT state FROM attempts WHERE intent=?")
    .get(intent);
  if (!row)
    throw new Fault(
      "No recorded attempt. Check Kindle before sending again.",
      404,
    );
  return { state: String(row.state) };
}
export async function send(
  lib: LibraryIndex,
  payload: { intent: string; book: string; format: string; confirm: boolean },
) {
  const { intent, book, format, confirm } = payload,
    c = lib.c,
    m = c.mail,
    db = lib.db,
    signal = lib.controller.signal;
  if (
    !m ||
    confirm !== true ||
    !/^[0-9a-f-]{36}$/i.test(intent) ||
    Object.keys(payload).length !== 4
  )
    throw new Fault("Confirm a configured email destination first.");
  const binding = hash(JSON.stringify([book, format, m.to]));
  const previous = db
    .prepare("SELECT binding,state FROM attempts WHERE intent=?")
    .get(intent);
  if (previous) {
    if (previous.binding !== binding)
      throw new Fault("That confirmation belongs to a different file.", 409);
    return { state: previous.state };
  }
  const { b, f } = lib.format(book, format);
  if (!["epub", "pdf"].includes(f.format))
    throw new Fault("Download this format instead.");
  const recent = db
    .prepare(
      "SELECT state FROM attempts WHERE binding=? AND (created>? OR state='submitting') ORDER BY created DESC LIMIT 1",
    )
    .get(binding, Date.now() - 60000);
  if (recent)
    throw new Fault(
      "A send was already requested. Check Kindle before trying again.",
      409,
    );
  db.prepare("INSERT INTO attempts VALUES(?,?,'submitting',?)").run(
    intent,
    binding,
    Date.now(),
  );
  let started = false,
    state = "failed";
  try {
    const file = await original(
      c,
      lib.connection.cred,
      f,
      b.title,
      signal,
      Math.floor(m.max * 0.75),
    );
    const raw = await new Composer({
      from: m.from,
      to: m.to,
      subject: "Folio",
      text: "Sent from your private library.",
      attachments: [
        {
          content: await file.buffer(),
          contentType: file.type,
          filename: file.name,
        },
      ],
      disableFileAccess: true,
      disableUrlAccess: true,
    })
      .compile()
      .build();
    if (raw.length > m.max)
      throw new Fault(
        "The encoded email exceeds the mail limit. Download instead.",
        413,
      );
    signal.throwIfAborted();
    const transport = mailTransport(c);
    const close = () => transport.close();
    signal.addEventListener("abort", close, { once: true });
    try {
      started = true;
      const response = await transport.sendMail({
        envelope: { from: m.from, to: [m.to] },
        raw,
      });
      state = response.accepted.length ? "accepted" : "failed";
    } finally {
      signal.removeEventListener("abort", close);
      close();
    }
  } catch (e) {
    const code = (e as { responseCode?: number }).responseCode;
    if (started && !(code && code >= 400 && code < 600)) state = "unknown";
    if (!started && e instanceof Fault) throw e;
  } finally {
    if (!signal.aborted)
      db.prepare("UPDATE attempts SET state=? WHERE intent=?").run(
        state,
        intent,
      );
  }
  return { state };
}
