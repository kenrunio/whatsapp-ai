import { describe, expect, it, vi } from "vitest";

import { fallbackSender, type SendReader } from "../src/main/bg/send";

const reader = (err: Error | null, sendAvailable: boolean) => ({
  call: vi.fn(async (op: string) => {
    if (op === "sendText") {
      if (err) throw err;
      return "ID1";
    }
    if (op === "chats") return [{ id: "G@g.us", name: "Edith" }];
    return null;
  }),
  health: vi.fn(async () => ({ ok: true, problems: [], actions: { sendText: sendAvailable }, version: "" })),
}) as unknown as SendReader & { call: ReturnType<typeof vi.fn> };

describe("WhatsApp's own send, else the screen", () => {
  it("sent: no screen", async () => {
    const screen = vi.fn(async () => true);
    expect(await fallbackSender(reader(null, true), screen, () => "").call("sendText", "G@g.us", "hi")).toBe("ID1");
    expect(screen).not.toHaveBeenCalled();
  });
  it("WhatsApp's send function gone: on screen, in that group by its name", async () => {
    const screen = vi.fn(async () => true);
    await fallbackSender(reader(new Error("WhatsApp's send isn't available."), false), screen, () => "").call("sendText", "G@g.us", "hi");
    // with the group's id: the page asks main to confirm the open chat is that one before pressing send
    expect(screen).toHaveBeenCalledWith("Edith", "hi", "G@g.us");
  });
  it("a timeout or 'didn't show as sent' (it may have gone out): no second copy on screen", async () => {
    const screen = vi.fn(async () => true);
    await expect(fallbackSender(reader(new Error("WhatsApp didn't answer in 30 s."), true), screen, () => "").call("sendText", "G@g.us", "hi")).rejects.toThrow();
    await expect(fallbackSender(reader(new Error("The message didn't show as sent."), true), screen, () => "").call("sendText", "G@g.us", "hi")).rejects.toThrow();
    expect(screen).not.toHaveBeenCalled();
  });
  it("other operations go straight to the page", async () => {
    const r = reader(null, true);
    await fallbackSender(r, vi.fn(), () => "").call("chats");
    expect(r.call).toHaveBeenCalledWith("chats");
  });
});
