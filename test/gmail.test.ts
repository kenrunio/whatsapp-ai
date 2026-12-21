import { beforeEach, describe, expect, it, vi } from "vitest";

const got: string[] = [];
let replies: Record<string, unknown> = {};
vi.mock("../src/main/google/auth", () => ({
  googleGet: async (url: string) => {
    got.push(url);
    const key = Object.keys(replies).find((k) => url.includes(k));
    if (!key) throw new Error(`no reply for ${url}`);
    return replies[key];
  },
}));
import { readMail, searchMail, bodyText } from "../src/main/google/gmail";

const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const hdr = (o: Record<string, string>) => Object.entries(o).map(([name, value]) => ({ name, value }));

beforeEach(() => {
  got.length = 0;
  replies = {};
});

describe("Gmail, read-only", () => {
  it("search: Gmail's own search, then only the headers and a snippet of each", async () => {
    replies = {
      "messages?": { messages: [{ id: "a1" }, { id: "a2" }] },
      "messages/a1?": { id: "a1", labelIds: ["INBOX", "UNREAD"], snippet: "Your flight LY 007 on 3 Jan", payload: { headers: hdr({ From: "El Al <no-reply@elal.com>", Subject: "Booking confirmed", Date: "Mon, 14 Dec 2026 10:00:00 +0200" }) } },
      "messages/a2?": { id: "a2", labelIds: ["INBOX"], snippet: "Seat 12A", payload: { headers: hdr({ From: "El Al <no-reply@elal.com>", Subject: "Check-in open" }) } },
    };
    const r = await searchMail("from:elal flight", 5);
    expect(new URL(got[0]).searchParams.get("q")).toBe("from:elal flight");
    expect(got[0]).toContain("maxResults=5");
    expect(got[1]).toContain("format=metadata");
    expect(r).toEqual([
      { id: "a1", from: "El Al <no-reply@elal.com>", to: "", subject: "Booking confirmed", date: "Mon, 14 Dec 2026 10:00:00 +0200", snippet: "Your flight LY 007 on 3 Jan", unread: true },
      { id: "a2", from: "El Al <no-reply@elal.com>", to: "", subject: "Check-in open", date: "", snippet: "Seat 12A", unread: false },
    ]);
  });
  it("nothing found: an empty list", async () => {
    replies = { "messages?": {} };
    expect(await searchMail("nothing like this")).toEqual([]);
  });
  it("one email: its text (plain text preferred, else the HTML without tags) and its attachments' names", async () => {
    replies = {
      "messages/a1?": {
        id: "a1",
        payload: {
          headers: hdr({ From: "Dan <dan@x.com>", To: "me@x.com", Subject: "Dinner", Date: "Mon" }),
          mimeType: "multipart/mixed",
          parts: [
            { mimeType: "multipart/alternative", parts: [{ mimeType: "text/plain", body: { data: b64("See you at 8 at Mashya.\r\nDan") } }, { mimeType: "text/html", body: { data: b64("<p>See you</p>") } }] },
            { mimeType: "application/pdf", filename: "menu.pdf", body: { attachmentId: "x" } },
          ],
        },
      },
    };
    const m = await readMail("a1");
    expect(got[0]).toContain("format=full");
    expect(m).toMatchObject({ id: "a1", from: "Dan <dan@x.com>", to: "me@x.com", subject: "Dinner", text: "See you at 8 at Mashya.\nDan", attachments: ["menu.pdf"] });
  });
  it("HTML only: tags, styles and scripts go, entities are read, and a long email is cut", () => {
    const html = "<style>p{color:red}</style><script>x()</script><p>Hello&nbsp;&amp; welcome</p><br><div>Second line</div>";
    expect(bodyText({ mimeType: "text/html", body: { data: b64(html) } })).toBe("Hello & welcome\n\nSecond line");
    const long = bodyText({ mimeType: "text/plain", body: { data: b64("x".repeat(20000)) } });
    expect(long.length).toBeLessThan(9000);
    expect(long.endsWith("…(cut)")).toBe(true);
  });
});
