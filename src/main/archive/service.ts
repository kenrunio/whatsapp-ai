// The archive while WhatsApp Edith runs: open while the setting is on, closed (and optionally deleted)
// when he turns it off. The file is archive.db in the user data folder.

import { app } from "electron";
import { existsSync } from "node:fs";
import path from "node:path";

import { archiveKey } from "../settings";
import { Archive, deleteArchive } from "./db";

let archive: Archive | null = null;

export const archiveFile = () => path.join(app.getPath("userData"), "archive.db");

export const currentArchive = () => archive;

/** Open or close it to match the setting; excluded = chat ids left out of search. */
export function applyArchive(enabled: boolean, excluded: string[]): Archive | null {
  if (enabled && !archive) archive = Archive.open(archiveFile(), archiveKey(existsSync(archiveFile())));
  if (!enabled && archive) {
    archive.close();
    archive = null;
  }
  if (archive) {
    archive.excluded.clear();
    for (const id of excluded) archive.excluded.add(id);
  }
  return archive;
}

/** Delete everything kept (Personal Settings › Delete the archive). */
export function eraseArchive() {
  const was = !!archive;
  archive?.close();
  archive = null;
  deleteArchive(archiveFile());
  if (was) archive = Archive.open(archiveFile(), archiveKey(false));
}
