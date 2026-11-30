// AI conversation: the main process's record of each running conversation — the reply limit, how it
// ends, and what the user is told.
import { describe, expect, it } from "vitest";

import { Conversations, rememberedForm, savedWith } from "../src/main/conversation";
import { FORM_DEFAULTS } from "../src/shared/conversation";

const form = { ...FORM_DEFAULTS, instructions: "Panels stopped.", target: "A visit is booked.", maxReplies: 10 };
const setup = () => {
  const notes: [string, string][] = [];
  const c = new Conversations((title, body) => notes.push([title, body]));
  return { c, notes };
};

describe("conversation state", () => {
  it("refuses a form that isn't filled in", () => {
    const { c } = setup();
    expect(() => c.start("SolarEdge", { ...form, target: "" }, "", false)).toThrow(/target/i);
    expect(c.get("SolarEdge")).toBeNull();
  });

  it("starts, and may reply", () => {
    const { c } = setup();
    const v = c.start("SolarEdge", form, "true_0", true);
    expect(v).toMatchObject({ chat: "SolarEdge", sent: 0, sentIds: [], startedWithId: "true_0", running: true, finishing: false, calendar: true });
    expect(c.mayReply("SolarEdge")).toBe(true);
  });

  it("stops at the reply limit and says the target wasn't reached", () => {
    const { c, notes } = setup();
    c.start("SolarEdge", form, "", false);
    for (let i = 1; i <= 10; i++) c.sent("SolarEdge", `true_${i}`);
    expect(c.get("SolarEdge")).toMatchObject({ sent: 10, running: false });
    expect(c.mayReply("SolarEdge")).toBe(false);
    expect(notes).toEqual([["AI conversation with SolarEdge", "10 replies sent — target not reached."]]);
  });

  it("hands back: stops and tells the user why", () => {
    const { c, notes } = setup();
    c.start("SolarEdge", form, "", false);
    expect(c.decided("SolarEdge", { action: "handoff", text: "", reason: "They asked for the serial number." })).toMatchObject({ action: "handoff" });
    expect(c.get("SolarEdge")?.running).toBe(false);
    expect(notes).toEqual([["AI conversation with SolarEdge", "Handed back to you: They asked for the serial number."]]);
  });

  it("target reached with a closing message: sends it, then stops", () => {
    const { c, notes } = setup();
    c.start("SolarEdge", form, "", false);
    c.decided("SolarEdge", { action: "done", text: "Great, thanks!", reason: "Tue 2 Dec 10:00." });
    expect(c.get("SolarEdge")).toMatchObject({ running: true, finishing: true });
    expect(notes).toEqual([]);
    c.sent("SolarEdge", "true_5");
    expect(c.get("SolarEdge")).toMatchObject({ running: false, sent: 1 });
    expect(notes).toEqual([["AI conversation with SolarEdge", "Target reached. Tue 2 Dec 10:00."]]);
  });

  it("a closing message the page never sent (they wrote again, the chat was left) doesn't leave it stuck", () => {
    const { c, notes } = setup();
    c.start("SolarEdge", form, "", false);
    c.decided("SolarEdge", { action: "done", text: "Great, thanks!", reason: "Booked." });
    expect(c.mayReply("SolarEdge")).toBe(true);
    c.decided("SolarEdge", { action: "reply", text: "Sorry, which day?", reason: "" });
    expect(c.get("SolarEdge")?.finishing).toBe(false);
    c.sent("SolarEdge", "true_7");
    expect(c.get("SolarEdge")).toMatchObject({ running: true, sent: 1 });
    expect(notes).toEqual([]);
  });

  it("target reached without a closing message: stops at once", () => {
    const { c, notes } = setup();
    c.start("SolarEdge", form, "", false);
    c.decided("SolarEdge", { action: "done", text: "", reason: "Booked." });
    expect(c.get("SolarEdge")?.running).toBe(false);
    expect(notes).toEqual([["AI conversation with SolarEdge", "Target reached. Booked."]]);
  });

  it("stopped by the user: no notification; taken over or failed: says so", () => {
    const { c, notes } = setup();
    c.start("A", form, "", false);
    c.stop("A", "user");
    c.start("B", form, "", false);
    c.stop("B", "took-over");
    c.start("C", form, "", false);
    c.stop("C", "error", "The AI didn't answer.");
    expect(notes).toEqual([
      ["AI conversation with B", "Stopped — you took over."],
      ["AI conversation with C", "Stopped: The AI didn't answer."],
    ]);
    expect(c.get("A")?.running).toBe(false);
  });

  it("finds the chat however WhatsApp writes its name", () => {
    const { c } = setup();
    c.start("Solar Edge", form, "", false);
    expect(c.get("‎Solar Edge ")?.chat).toBe("Solar Edge");
  });
});

describe("what the form remembers", () => {
  const empty = { forms: {}, standing: "" };
  it("standing instructions are the same in every chat; the rest is per chat", () => {
    const saved = savedWith(empty, "SolarEdge", { ...form, standing: "No emoji." });
    expect(rememberedForm(saved, "SolarEdge")).toMatchObject({ standing: "No emoji.", instructions: form.instructions, target: form.target });
    expect(rememberedForm(saved, "Yakira Green")).toEqual({ ...FORM_DEFAULTS, standing: "No emoji." });
  });
  it("changing them in one chat changes them for all", () => {
    let saved = savedWith(empty, "SolarEdge", { ...form, standing: "No emoji." });
    saved = savedWith(saved, "Yakira Green", { ...form, instructions: "Pick-up time", standing: "Keep it short." });
    expect(rememberedForm(saved, "SolarEdge").standing).toBe("Keep it short.");
    expect(rememberedForm(saved, "SolarEdge").instructions).toBe(form.instructions);
  });
  it("finds the chat however WhatsApp writes its name", () => {
    const saved = savedWith(empty, "Solar Edge", form);
    expect(rememberedForm(saved, "\u200esolar edge ").instructions).toBe(form.instructions);
    expect(Object.keys(savedWith(saved, "\u200eSolar Edge", form).forms)).toHaveLength(1);
  });
});
