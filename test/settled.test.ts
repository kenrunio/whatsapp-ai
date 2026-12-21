import { describe, expect, it } from "vitest";

import { chatListSettled } from "../src/main/bg/settled";

const reads = (counts: number[]) => {
  let i = 0;
  return async () => counts[Math.min(i++, counts.length - 1)];
};
const noSleep = async () => {};

describe("waiting for WhatsApp's chat list", () => {
  it("a few chats first, the rest seconds later (seen 21 Dec 2026: 10 of 960): waits for the whole list", async () => {
    expect(await chatListSettled(reads([0, 0, 10, 10, 10, 10, 960, 960, 960]), { known: 950, sleep: noSleep })).toBe(960);
  });
  it("still growing: waits until it stops", async () => {
    expect(await chatListSettled(reads([200, 500, 900, 960, 960, 960]), { known: 0, sleep: noSleep })).toBe(960);
  });
  it("nothing kept yet (a first start): the list as it stands once it holds still", async () => {
    expect(await chatListSettled(reads([0, 12, 12, 12]), { known: 0, sleep: noSleep })).toBe(12);
  });
  it("never fills (chats deleted since, or WhatsApp stuck): gives up with what there is", async () => {
    expect(await chatListSettled(reads([10]), { known: 950, sleep: noSleep, tries: 20 })).toBe(10);
  });
});
