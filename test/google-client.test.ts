import { describe, expect, it } from "vitest";
import { checkClientFile, GOOGLE_SETUP_LINKS } from "../src/main/google/clientfile";

const desktop = JSON.stringify({ installed: { client_id: "1-abc.apps.googleusercontent.com", client_secret: "s", redirect_uris: ["http://localhost"] } });

describe("the Google client file someone picks or drops", () => {
  it("a Desktop app client, as Google downloads it, is accepted", () => {
    expect(() => checkClientFile(desktop)).not.toThrow();
  });
  it("a Web application client is refused, saying which kind to make", () => {
    const web = JSON.stringify({ web: { client_id: "1-abc.apps.googleusercontent.com", client_secret: "s" } });
    expect(() => checkClientFile(web)).toThrow(/Web application.*Desktop app/s);
  });
  it("a service account key is refused", () => {
    expect(() => checkClientFile(JSON.stringify({ type: "service_account", private_key: "x", client_id: "1" }))).toThrow(/service account.*Desktop app/s);
  });
  it("something that isn't a client file is refused", () => {
    expect(() => checkClientFile("not json")).toThrow(/isn't a Google client file/);
    expect(() => checkClientFile(JSON.stringify({ hello: 1 }))).toThrow(/isn't a Google client file/);
    expect(() => checkClientFile(JSON.stringify({ installed: { client_id: "1" } }))).toThrow(/isn't a Google client file/);
    expect(() => checkClientFile("x".repeat(70_000))).toThrow(/isn't a Google client file/);
  });
  it("the guide's links: one per step that has a page, all on Google's console, the first turning on the three APIs", () => {
    expect(GOOGLE_SETUP_LINKS).toHaveLength(4);
    for (const u of GOOGLE_SETUP_LINKS) expect(new URL(u).origin).toBe("https://console.cloud.google.com");
    for (const api of ["calendar-json.googleapis.com", "people.googleapis.com", "gmail.googleapis.com"]) expect(GOOGLE_SETUP_LINKS[0]).toContain(api);
  });
});
