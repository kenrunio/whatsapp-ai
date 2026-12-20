// AI summary: what the model reads, and the call against the fake model.
import { beforeAll, describe, expect, it } from "vitest";

import { AiConfig } from "../src/main/ai/client";
import { FAKE_KEY, startFake } from "../src/main/ai/fake";
import { summarize, summaryPrompt, summaryTranscripts } from "../src/main/ai/summary";
import { Conversations } from "../src/main/conversation";
import { FORM_DEFAULTS } from "../src/shared/conversation";
import { SumChat, SumInput, SumMessage } from "../src/shared/summary";

let base = "";
beforeAll(async () => {
  base = await startFake();
});
const cfg = (provider: "gemini" | "claude" = "gemini"): AiConfig => ({ provider, model: "gemini-2.5-flash", base, key: FAKE_KEY, demo: true });
const me = { name: "Alex Stone", gender: "" as const };
const clock = { today: "Sunday 20 December 2026", todayDate: "2026-12-20", timeNow: "13:00", timeZone: "Asia/Jerusalem" };

const m = (id: string, text: string, o: Partial<SumMessage> = {}): SumMessage => ({ id, from: "Dan", me: false, time: "12:58", text, forMe: false, ...o });
const chat = (name: string, messages: SumMessage[], o: Partial<SumChat> = {}): SumChat => ({ chat: name, isGroup: false, phone: "", count: messages.length, skipped: 0, messages, lastId: messages.at(-1)?.id ?? "", ...o });
const input = (chats: SumChat[]): SumInput => ({ chats, stillUnread: [], startedAt: 0 });

describe("AI summary: what the model reads", () => {
  it("marks messages for him and his own, and keeps a message's line breaks inside it", () => {
    const [t] = summaryTranscripts(input([chat("Board", [m("1", "hi\nall"), m("2", "@Alex Stone deck?", { forMe: true }), m("3", "sent", { me: true, from: "Alex Stone" })], { isGroup: true })]));
    expect(t).toEqual({
      chat: "Board",
      kind: "group",
      new_messages: 3,
      transcript: "[12:58] Dan: hi ⏎ all\n[12:58] [for you] Dan: @Alex Stone deck?\n[12:58] [me] Alex Stone: sent",
    });
  });

  it("trims groups' oldest messages before any person's when it's too long", () => {
    const long = (n: number) => Array.from({ length: n }, (_, i) => m(`g${i}`, "x".repeat(90)));
    const out = summaryTranscripts(input([chat("Yael", [m("p1", "y".repeat(90)), m("p2", "z".repeat(90))]), chat("Board", long(10), { isGroup: true })]), 700);
    const person = out.find((c) => c.chat === "Yael")!;
    const group = out.find((c) => c.chat === "Board")!;
    expect(person.transcript.split("\n")).toHaveLength(2);
    expect(group.transcript.split("\n").length).toBeLessThan(10);
    expect(group.transcript.endsWith("x".repeat(90))).toBe(true);
    expect(out.reduce((s, c) => s + c.transcript.length, 0)).toBeLessThanOrEqual(700);
  });

  it("asks in his language, naming him", () => {
    const p = JSON.parse(summaryPrompt(input([chat("Yael", [m("1", "hi")])]), me, "English", clock));
    expect(p).toMatchObject({ task: "chat.summary", language: "English", me: "Alex Stone", today: clock.today });
    expect(p.chats).toHaveLength(1);
  });
});

describe("AI summary: the call", () => {
  for (const provider of ["gemini", "claude"] as const) {
    it(`summarises people and groups (${provider})`, async () => {
      const ai = await summarize(
        cfg(provider),
        input([chat("Yael", [m("1", "dinner at 8?")]), chat("Board", [m("2", "@Alex Stone deck?", { forMe: true }), m("3", "lunch")], { isGroup: true })]),
        me,
        "English",
        clock,
      );
      expect(ai.people).toEqual([{ chat: "Yael", summary: "Summary: dinner at 8?" }]);
      expect(ai.groups).toEqual([{ chat: "Board", forYou: "@Alex Stone deck?", other: ["topics in Board"] }]);
    });
  }
});

describe("AI conversation: is one running?", () => {
  it("says whether any AI conversation runs", () => {
    const c = new Conversations(() => {});
    expect(c.anyRunning()).toBe(false);
    c.start("Dan", { ...FORM_DEFAULTS, instructions: "x", target: "y" }, "", false);
    expect(c.anyRunning()).toBe(true);
    c.stop("Dan", "user");
    expect(c.anyRunning()).toBe(false);
  });
});
