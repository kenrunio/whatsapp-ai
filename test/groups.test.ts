import { beforeEach, describe, expect, it } from "vitest";
import { findOwnGroup, memberWait, onlyMe, whoIsIn } from "../src/main/bg/groups";

const ME = "972500000001@c.us";
const ME_LID = "111@lid";
const SUMS = "120363999@g.us";

/** a group whose members WhatsApp loads only after `after` asks (a group just made) */
function reader(members: string[], after = 0) {
  let asked = 0;
  return {
    asked: () => asked,
    async call<T>(op: string, ...args: any[]): Promise<T> {
      if (op === "participants") return (++asked > after ? members : []) as T;
      if (op === "me") return { pn: ME, lid: ME_LID } as T;
      if (op === "chats") return [{ id: SUMS, name: "Summaries", isGroup: true }] as T;
      throw new Error(op + args);
    },
  };
}

beforeEach(() => {
  memberWait.tries = 5;
  memberWait.gapMs = 1;
});

describe("who is in his own group", () => {
  it("only him (by either of his ids)", async () => {
    expect(await whoIsIn(reader([ME_LID]), SUMS)).toBe("me");
    expect(await whoIsIn(reader([ME]), SUMS)).toBe("me");
  });
  it("someone else", async () => {
    expect(await whoIsIn(reader([ME_LID, "972509999999@c.us"]), SUMS)).toBe("others");
  });
  it("a group just made: waits for WhatsApp to load its members", async () => {
    const r = reader([ME_LID], 3);
    expect(await whoIsIn(r, SUMS)).toBe("me");
    expect(r.asked()).toBe(4);
  });
  it("members never loaded: not known (not 'someone else'), and not only him", async () => {
    expect(await whoIsIn(reader([]), SUMS)).toBe("unknown");
    expect(await onlyMe(reader([]), SUMS)).toBe(false);
  });
  it("the summaries group just made isn't said to have someone else in it", async () => {
    const f = await findOwnGroup(reader([ME_LID], 2), "Summaries", SUMS, "the summary");
    expect(f.ok).toBe(true);
  });
  it("members not loaded: says so, not that someone else is there", async () => {
    const f = await findOwnGroup(reader([]), "Summaries", SUMS, "the summary");
    expect(f).toMatchObject({ ok: false });
    expect((f as { why: string }).why).toMatch(/hasn't loaded who is in Summaries/);
    expect((f as { why: string }).why).not.toMatch(/Someone else/);
  });
});
