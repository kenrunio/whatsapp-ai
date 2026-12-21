// AI summary, in the page: only the status line when a run ends. It is set up in Personal Settings
// (under the AI assistant); the run reads in the background and sends from the main process
// (src/main/summary-run.ts).
// Design: docs/superpowers/specs/2026-12-21-background-reading-design.md §5.

import { Result, SummaryOutcome } from "../shared/ipc";

type Call = <T>(channel: string, ...args: unknown[]) => Promise<Result<T>>;
type Kind = "info" | "ok" | "error" | "busy";

export interface SummaryDeps {
  call: Call;
  showStatus: (msg: string, kind: Kind) => void;
}

/** outcomes that aren't failures */
const QUIET = new Set(["Sent from another PC"]);

export function setupSummary(d: SummaryDeps) {
  /** A run ended (main → page). */
  function done(o: SummaryOutcome) {
    const n = `${o.chats} ${o.chats === 1 ? "chat" : "chats"}`;
    if (o.error && !QUIET.has(o.error)) d.showStatus(`AI summary: ${o.error}`, "error");
    else if (o.sent) d.showStatus(`AI summary of ${n} sent.`, "ok");
    else if (!o.error) d.showStatus("AI summary: nothing unread, nothing sent.", "info");
    else d.showStatus("", "info");
  }

  return { done };
}
