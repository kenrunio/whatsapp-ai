import { describe, expect, it } from "vitest";

import { runCli } from "../src/main/ai/cli";

describe("running the Claude CLI", () => {
  it("a CLI that stops before reading a long prompt is an error to show, not a crash", async () => {
    // node itself, refusing the CLI's flags at once: it exits without reading what is written to it
    const stopped = runCli(process.execPath, { system: "s", model: "m" } as never, "x".repeat(600_000));
    await expect(stopped).rejects.toThrow(/Claude CLI/);
    // the write error arrives a little later
    await new Promise((r) => setTimeout(r, 300));
  });
});
