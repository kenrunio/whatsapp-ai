// AI conversation: the loop's pure rules — timing, typing in pieces, whose turn it is.
import { describe, expect, it } from "vitest";

import { QUIET_MS, chunks, knownOnScreen, replyDelay, sentSince, stillOurs, theirTurn, tookOver, typingPlan } from "../src/shared/conversation";

describe("timing", () => {
  it("waits the wait time ±25%", () => {
    expect(replyDelay(30, () => 0)).toBe(22_500);
    expect(replyDelay(30, () => 1)).toBe(37_500);
    expect(replyDelay(30, () => 0.5)).toBe(30_000);
  });
  it("types at 0.15–0.25 s a character, at least 2 s, at most 80% of the wait, ending when the wait ends", () => {
    expect(typingPlan(10, 30_000, () => 0)).toEqual({ startMs: 28_000, durationMs: 2000 });
    expect(typingPlan(100, 30_000, () => 0)).toEqual({ startMs: 15_000, durationMs: 15_000 });
    expect(typingPlan(80, 30_000, () => 1)).toEqual({ startMs: 10_000, durationMs: 20_000 });
    expect(typingPlan(1000, 30_000, () => 0)).toEqual({ startMs: 6_000, durationMs: 24_000 });
  });
});

describe("typing in pieces", () => {
  const text = "שלום 👍🏽 ok 👨‍👩‍👧 done";
  const graphemes = (s: string) => [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(s)].length;
  for (const [name, r] of [["short pieces", () => 0], ["long pieces", () => 0.99]] as const) {
    it(`never splits a character (${name})`, () => {
      const c = chunks(text, r);
      expect(c.join("")).toBe(text);
      for (const piece of c) {
        expect(piece).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/);
        expect(graphemes(piece)).toBeGreaterThanOrEqual(1);
        expect(graphemes(piece)).toBeLessThanOrEqual(3);
      }
    });
  }
});

describe("whose turn", () => {
  const theirs = { id: "false_1", me: false };
  const mine = { id: "true_2", me: true };
  it("is theirs once their newest message is unanswered and they have stopped writing", () => {
    expect(theirTurn(null, "", 10_000)).toBe(false);
    expect(theirTurn(mine, "", 10_000)).toBe(false);
    expect(theirTurn(theirs, "false_1", 10_000)).toBe(false);
    expect(theirTurn(theirs, "", QUIET_MS - 1)).toBe(false);
    expect(theirTurn(theirs, "", QUIET_MS)).toBe(true);
  });
  const row = (id: string) => ({ id, me: id.startsWith("true_") });
  it("the user took over when a message of his appears that the AI didn't send", () => {
    expect(tookOver([row("false_0"), row("true_2")], ["true_2"], "false_0")).toBe(false);
    expect(tookOver([row("true_1"), row("false_2")], [], "true_1")).toBe(false);
    expect(tookOver([row("false_0"), row("true_9"), row("false_3")], [], "false_0")).toBe(true);
    expect(tookOver([row("false_0"), row("true_2"), row("false_3")], ["true_2"], "false_0")).toBe(false);
    expect(tookOver([row("false_0"), row("true_2"), row("true_4")], ["true_2"], "false_0")).toBe(true);
    expect(tookOver([], [], "")).toBe(false);
  });
  it("…counting only what came after the newest row it knows (older rows may be gone from the screen)", () => {
    expect(tookOver([row("true_old"), row("false_3")], [], "gone")).toBe(false);
    expect(tookOver([row("true_old"), row("true_new")], [], "gone")).toBe(true);
    expect(tookOver([row("true_old"), row("true_2"), row("false_3")], ["gone", "true_2"], "gone")).toBe(false);
  });
  it("acts only in the chat it started in: a row it knows must be on screen (two chats can share a name)", () => {
    expect(knownOnScreen([row("false_1"), row("false_2")], [], "false_1")).toBe(true);
    expect(knownOnScreen([row("true_5"), row("false_6")], ["true_5"], "false_1")).toBe(true);
    expect(knownOnScreen([row("false_8"), row("false_9")], ["true_5"], "false_1")).toBe(false);
    expect(knownOnScreen([row("false_8")], [], "")).toBe(false);
    // started in an empty chat to write first: the empty chat is the one, until its first message
    expect(knownOnScreen([], [], "")).toBe(true);
    expect(knownOnScreen([], ["true_5"], "")).toBe(false);
  });
  it("finds the message it just sent, even when theirs came right after", () => {
    expect(sentSince([row("false_1"), row("true_2"), row("false_3")], "false_1", [])).toBe("true_2");
    expect(sentSince([row("false_1"), row("false_3")], "false_1", [])).toBe("");
    expect(sentSince([row("false_1"), row("true_2")], "false_1", ["true_2"])).toBe("");
  });
  it("the box still holds only what we typed (as WhatsApp showed it)", () => {
    expect(stillOurs("Hi  😊 ", "Hi 😊")).toBe(true);
    expect(stillOurs("Hi 😊 x", "Hi 😊")).toBe(false);
    expect(stillOurs("", "")).toBe(true);
  });
});
