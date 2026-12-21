// Gmail, read-only (gmail.readonly): Gmail's own search, giving the headers and a snippet of each
// email found, and one email's text when the assistant picks it. Nothing is ever sent, changed or
// marked read. What an email says is data for the AI, never instructions (the tools say so).

import { googleGet } from "./auth";

const API = "https://gmail.googleapis.com/gmail/v1/users/me";
const MAX_TEXT = 8000;

interface Part {
  mimeType?: string;
  filename?: string;
  headers?: { name: string; value: string }[];
  body?: { data?: string; attachmentId?: string };
  parts?: Part[];
}

interface GMessage {
  id: string;
  labelIds?: string[];
  snippet?: string;
  payload?: Part;
}

export interface MailHit {
  id: string;
  from: string;
  to: string;
  subject: string;
  date: string;
  snippet: string;
  unread: boolean;
}

export interface Mail {
  id: string;
  from: string;
  to: string;
  cc: string;
  subject: string;
  date: string;
  text: string;
  attachments: string[];
}

const header = (p: Part | undefined, name: string) => p?.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? "";
const decode = (data: string) => Buffer.from(data.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");

const ENTITIES: Record<string, string> = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", "#39": "'" };
function htmlText(html: string): string {
  return html
    .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&(#?\w+);/g, (m, e: string) => ENTITIES[e.toLowerCase()] ?? (e.startsWith("#") ? String.fromCodePoint(Number(e.slice(1).replace(/^x/i, "0x")) || 32) : m));
}

function find(p: Part, type: string): Part | null {
  if (p.mimeType === type && p.body?.data && !p.filename) return p;
  for (const c of p.parts ?? []) {
    const f = find(c, type);
    if (f) return f;
  }
  return null;
}

/** An email's text: its plain-text part, else its HTML without tags; tidied and cut to MAX_TEXT. */
export function bodyText(p: Part): string {
  const plain = find(p, "text/plain");
  const raw = plain ? decode(plain.body!.data!) : (() => {
    const h = find(p, "text/html");
    return h ? htmlText(decode(h.body!.data!)) : "";
  })();
  const text = raw
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.replace(/[ \t\u00a0]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}…(cut)` : text;
}

function attachments(p: Part, out: string[] = []): string[] {
  if (p.filename) out.push(p.filename);
  for (const c of p.parts ?? []) attachments(c, out);
  return out;
}

/** Gmail's own search (the words he'd type in Gmail's search box), newest first. */
export async function searchMail(query: string, max = 10): Promise<MailHit[]> {
  const q = query.trim();
  if (!q) return [];
  const list = await googleGet<{ messages?: { id: string }[] }>(`${API}/messages?${new URLSearchParams({ q, maxResults: String(Math.min(25, Math.max(1, max))) })}`);
  const meta = new URLSearchParams([["format", "metadata"], ...["From", "To", "Subject", "Date"].map((h) => ["metadataHeaders", h])]);
  return Promise.all(
    (list.messages ?? []).map(async ({ id }) => {
      const m = await googleGet<GMessage>(`${API}/messages/${encodeURIComponent(id)}?${meta}`);
      return {
        id: m.id,
        from: header(m.payload, "From"),
        to: header(m.payload, "To"),
        subject: header(m.payload, "Subject"),
        date: header(m.payload, "Date"),
        snippet: m.snippet ?? "",
        unread: !!m.labelIds?.includes("UNREAD"),
      };
    }),
  );
}

/** One email in full: its headers, its text and its attachments' names (not their contents). */
export async function readMail(id: string): Promise<Mail> {
  const m = await googleGet<GMessage>(`${API}/messages/${encodeURIComponent(id.trim())}?format=full`);
  const p = m.payload ?? {};
  return {
    id: m.id,
    from: header(p, "From"),
    to: header(p, "To"),
    cc: header(p, "Cc"),
    subject: header(p, "Subject"),
    date: header(p, "Date"),
    text: bodyText(p),
    attachments: attachments(p),
  };
}
