// "Quit WhatsApp Edith" in the taskbar button's right-click menu starts the app with --quit.
import { describe, expect, it } from "vitest";

import { QUIT_ARG, wantsQuit } from "../src/main/quit";

describe("Quit from the taskbar's right-click menu", () => {
  it("a start with --quit asks the running app to quit", () => {
    expect(QUIT_ARG).toBe("--quit");
    expect(wantsQuit(["C:\Programs\whatsapp-ai\WhatsApp Edith.exe", "--quit"])).toBe(true);
    expect(wantsQuit(["electron.exe", "C:\repo", "--quit"])).toBe(true);
  });
  it("any other start just shows the window", () => {
    expect(wantsQuit(["C:\Programs\whatsapp-ai\WhatsApp Edith.exe"])).toBe(false);
    expect(wantsQuit(["WhatsApp Edith.exe", "--hidden"])).toBe(false);
    expect(wantsQuit(["WhatsApp Edith.exe", "--quitting-something"])).toBe(false);
  });
});
