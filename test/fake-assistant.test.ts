import { describe, expect, it } from "vitest";

import { answer } from "../src/main/ai/fake";

const p = (o: object) => JSON.stringify({ task: "chat.assistant", ...o });

describe("the fake model as the assistant", () => {
  it("searches for the longest word, then answers from the first hit", () => {
    expect(answer(p({ question: "when are the Doomsday tickets?" }), true, {})).toEqual({ calls: [{ name: "search_messages", args: { words: ["Doomsday"] } }] });
    const r = answer(p({ question: "x" }), true, { search_messages: { messages: [{ text: "20:15", chat: "Dan Amir", time: "2026-12-14 20:15" }] } });
    expect(JSON.parse(r.text!)).toEqual({ answer: "Found: 20:15 (Dan Amir, 2026-12-14 20:15)" });
    expect(JSON.parse(answer(p({ question: "x" }), true, { search_messages: { messages: [] } }).text!).answer).toBe("I couldn't find it.");
  });
  it("a forward: searches its words", () => {
    expect(answer(p({ question: "What is this about?", forwarded: "parcel waiting" }), true, {}).calls![0].args).toEqual({ words: ["waiting"] });
  });
  it("remember", () => {
    expect(answer(p({ question: "remember that Sara is my wife" }), true, {}).calls).toEqual([{ name: "remember", args: { text: "Sara is my wife", asked: true } }]);
  });
});
