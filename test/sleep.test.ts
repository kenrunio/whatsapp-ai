import { describe, expect, it } from "vitest";

import { parseSleep, sleepWarning } from "../src/main/sleep";

const OUT = (ac: string, dc: string) => `Power Scheme GUID: 381b4222-f694-41f0-9685-ff5bb260df2e  (Balanced)
  GUID Alias: SCHEME_BALANCED
  Subgroup GUID: 238c9fa8-0aad-41ed-83f4-97be242c8f20  (Sleep)
    GUID Alias: SUB_SLEEP
    Power Setting GUID: 29f6c1db-86da-48c5-9fdb-f2b67b1f44da  (Sleep after)
      GUID Alias: STANDBYIDLE
      Minimum Possible Setting: 0x00000000
      Maximum Possible Setting: 0xffffffff
      Possible Settings increment: 0x00000001
      Possible Settings units: Seconds
    Current AC Power Setting Index: ${ac}
    Current DC Power Setting Index: ${dc}
`;

describe("the sleep setting", () => {
  it("reads Windows' power plan", () => {
    expect(parseSleep(OUT("0x00000708", "0x00000258"))).toEqual({ ac: 1800, dc: 600 });
    expect(parseSleep(OUT("0x00000000", "0x00000000"))).toEqual({ ac: 0, dc: 0 });
  });
  it("in another language: the last two values", () => {
    const he = OUT("0x00000708", "0x00000258").replace("Current AC Power Setting Index", "אינדקס הגדרת מתח AC נוכחי").replace("Current DC Power Setting Index", "אינדקס הגדרת מתח DC נוכחי");
    expect(parseSleep(he)).toEqual({ ac: 1800, dc: 600 });
  });
  it("unreadable: null", () => expect(parseSleep("Invalid Parameters")).toBeNull());
  it("the warning", () => {
    expect(sleepWarning({ ac: 1800, dc: 600 })).toBe("This PC goes to sleep after 30 minutes (10 on battery). The assistant only answers while it is awake.");
    expect(sleepWarning({ ac: 0, dc: 0 })).toBeNull();
    expect(sleepWarning({ ac: 0, dc: 600 })).toBe("This PC goes to sleep after 10 minutes on battery. The assistant only answers while it is awake.");
    expect(sleepWarning({ ac: 3600, dc: 0 })).toBe("This PC goes to sleep after 1 hour (never on battery). The assistant only answers while it is awake.");
    expect(sleepWarning({ ac: 1800, dc: 1800 })).toBe("This PC goes to sleep after 30 minutes. The assistant only answers while it is awake.");
  });
});
