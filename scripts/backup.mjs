import { DatabaseSync, backup } from "node:sqlite";
import { createReadStream, mkdtempSync, rmSync } from "node:fs";
import { pipeline } from "node:stream/promises";
import { join } from "node:path";
process.umask(0o077);
const db = new DatabaseSync(process.env.FOLIO_DB || "/data/folio.sqlite", {
  readOnly: true,
});
const dir = mkdtempSync(
    join(process.env.FOLIO_BACKUP_DIR || "/data", "backup-"),
  ),
  dest = join(dir, "copy.sqlite");
try {
  await backup(db, dest);
  const copy = new DatabaseSync(dest);
  copy.exec("PRAGMA journal_mode=DELETE;DELETE FROM sessions;");
  if (copy.prepare("SELECT 1 FROM sqlite_master WHERE name='devices'").get())
    copy.exec("DELETE FROM devices");
  // Restoring a snapshot must never authorize a later SMTP send.
  if (copy.prepare("SELECT 1 FROM sqlite_master WHERE name='operations'").get())
    copy.exec("DELETE FROM operations WHERE active=1");
  if (copy.prepare("PRAGMA integrity_check").get().integrity_check !== "ok")
    throw Error("Backup verification failed.");
  copy.close();
  await pipeline(createReadStream(dest), process.stdout);
} finally {
  db.close();
  rmSync(dir, { recursive: true, force: true });
}
