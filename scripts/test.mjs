// Runs the unit tests under Electron's own Node (24): the encrypted archive's SQLite add-on
// (better-sqlite3-multiple-ciphers) needs it, and it is the Node the app runs on.
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";

const electron = createRequire(import.meta.url)("electron");
const r = spawnSync(electron, ["node_modules/vitest/vitest.mjs", "run", ...process.argv.slice(2)], {
  stdio: "inherit",
  env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
});
process.exit(r.status ?? 1);
