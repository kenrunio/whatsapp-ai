import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ app: { getPath: () => "." }, safeStorage: {}, shell: {} }));
let saved: any = {};
vi.mock("../src/main/settings", async (orig) => ({
  ...(await orig<any>()),
  getSecret: (n: string) => (n === "googleRefreshToken" ? "refresh" : n === "googleClient" ? JSON.stringify({ clientId: "id", clientSecret: "s" }) : null),
  getSettings: () => saved.now,
  setSettings: (p: any) => (saved.patch = p),
}));
import { defaultSettings, mergeSettings } from "../src/main/settings";
import { accessToken } from "../src/main/google/auth";

const reply = (scope: string) =>
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ access_token: "t", expires_in: 3600, scope }), { status: 200 }));

beforeEach(() => {
  saved = { now: defaultSettings("C:/nowhere") };
});

describe("whether Google allowed Gmail", () => {
  it("is kept in the settings (it was dropped: the defaults didn't have it)", () => {
    expect(mergeSettings(defaultSettings("C:/x"), { google: { email: "him@x.com", gmail: true } } as any).google).toEqual({ email: "him@x.com", gmail: true });
  });
  it("is taken from what Google grants each time the access is renewed: no new sign-in needed", async () => {
    saved.now.google = { email: "him@x.com", gmail: false };
    reply("openid https://www.googleapis.com/auth/calendar.readonly https://www.googleapis.com/auth/gmail.readonly");
    await accessToken(true);
    expect(saved.patch).toEqual({ google: { gmail: true } });
  });
  it("Gmail taken away on Google's side: it says so again", async () => {
    saved.now.google = { email: "him@x.com", gmail: true };
    reply("openid https://www.googleapis.com/auth/calendar.readonly");
    await accessToken(true);
    expect(saved.patch).toEqual({ google: { gmail: false } });
  });
});
