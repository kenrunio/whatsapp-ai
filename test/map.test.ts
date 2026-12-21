import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ app: { getPath: () => "." } }));
import { validMap } from "../src/main/bg/map";
import { DEFAULT_MAP } from "../src/shared/bg";

describe("reading map", () => {
  it("the built-in one is valid", () => expect(validMap(DEFAULT_MAP)).toBe(true));
  it("paths of names only", () => {
    expect(validMap({ ...DEFAULT_MAP, msg: { ...DEFAULT_MAP.msg, body: ["__proto__"] } })).toBe(false);
    expect(validMap({ ...DEFAULT_MAP, msg: { ...DEFAULT_MAP.msg, body: "body" } })).toBe(false);
    expect(validMap({ ...DEFAULT_MAP, msg: { ...DEFAULT_MAP.msg, body: [] } })).toBe(false);
    expect(validMap({ ...DEFAULT_MAP, where: { msgs: ["A"], chats: ["B", "C"] } })).toBe(false);
    const { caption, ...rest } = DEFAULT_MAP.msg;
    expect(validMap({ ...DEFAULT_MAP, msg: rest })).toBe(false);
  });
});
