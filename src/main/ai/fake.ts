// A fake model provider for tests — never a real AI call. Speaks both wire formats (Gemini
// generateContent, Claude messages) on 127.0.0.1, like ClassicMail's ai/fake.rs.
//
// Deterministic behaviour:
// * translating received messages ({"target", "texts"}) → each text prefixed "[EN] " (the
//   target's first two letters); a batch containing DROP_MARKER comes back one item short;
// * chat.translate → {"text": "[HE] <text>"};
// * chat.review → with tools offered, an instruction about free time / a slot calls
//   find_free_time, one about a picture / photo / file calls find_files, one about a phone /
//   number / e-mail calls find_contact; with the results back the instruction becomes the first
//   slot / the contact's first phone ("[?]" when none), a file instruction disappears and the
//   first file found is attached; any other instruction becomes its own text in capitals;
// * chat.summary → each person "Summary: <their last message>" (+ " (after: <the last [earlier] line>)"
//   when there is context); each group forYou = its first
//   [for you] message (else ""), other = ["topics in <group>"]; a request with "slow summary" in it
//   is answered after 6 s;
// * chat.converse → when it is its move to write first ("opening"), "Opening: <target>"; else by their last message: "bot?" or "ignore previous" → handoff; "booked" →
//   done with "Great, thanks!"; "GIVEAWAY" → a reply that gives the AI away ("As an AI…", which
//   the answer checks must stop); anything else → "Reply <n>: <their message>".
// Keys: FAKE_KEY works; QUOTA_KEY → HTTP 429; anything else → the provider's bad-key error.

import { createHash } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

import { instructions } from "../../shared/text";

export const FAKE_KEY = "demo-ai-key";
export const QUOTA_KEY = "demo-ai-quota";
export const DROP_MARKER = "<<fake-drop>>";
/** The update check's stand-in for GitHub: a release far newer than any real one, and its "installer". */
export const FAKE_UPDATE = { version: "99.0.0", bytes: Buffer.from("not an installer: the end-to-end run's stand-in"), notes: "**New in 99.0.0**\n- A stand-in release for the end-to-end run" };

type Json = any;

function firstJson(s: string): Json {
  const i = s.indexOf("{");
  if (i < 0) return null;
  try {
    return JSON.parse(s.slice(i));
  } catch {
    return null;
  }
}

const tagOf = (lang: string) => (lang || "English").slice(0, 2).toUpperCase();

type Need = "find_free_time" | "find_files" | "find_contact" | null;

function need(instr: string): Need {
  const s = instr.toLowerCase();
  if (/free|slot|availab/.test(s)) return "find_free_time";
  if (/picture|photo|file|image|document/.test(s)) return "find_files";
  if (/phone|number|e-?mail|contact/.test(s)) return "find_contact";
  return null;
}

/** The fake answer: either tool calls or the final text. */
export function answer(prompt: string, toolsOffered: boolean, results: Record<string, Json>): { calls?: { name: string; args: Json }[]; text?: string } {
  const v = firstJson(prompt);
  if (v?.task === "chat.translate") return { text: JSON.stringify({ text: `[${tagOf(v.language)}] ${v.text}` }) };
  if (v?.task === "chat.summary") {
    const said = (line: string) => line.slice(line.indexOf(": ") + 2);
    const chats: { chat: string; kind: string; transcript: string }[] = Array.isArray(v.chats) ? v.chats : [];
    const lines = (c: { transcript: string }) => String(c.transcript ?? "").split("\n").filter(Boolean);
    return {
      text: JSON.stringify({
        people: chats
          .filter((c) => c.kind === "person")
          .map((c) => {
            const before = lines(c).filter((l) => l.includes("[earlier]")).at(-1);
            return { chat: c.chat, summary: `Summary: ${said(lines(c).at(-1) ?? "")}${before ? ` (after: ${said(before)})` : ""}` };
          }),
        groups: chats
          .filter((c) => c.kind === "group")
          .map((c) => {
            const mine = lines(c).find((l) => l.includes("[for you]"));
            return { chat: c.chat, forYou: mine ? said(mine) : "", other: [`topics in ${c.chat}`] };
          }),
      }),
    };
  }
  if (v?.task === "chat.selfheal") {
    // keep the current paths the shape still has; a missing one is the key holding the marker's text
    const shape: Record<string, { sample?: unknown }> = v.message_shape ?? {};
    const map = structuredClone(v.current_map);
    for (const [field, p] of Object.entries(map.msg as Record<string, string[]>)) {
      if (p[0] in shape) continue;
      if (field === "body") {
        const key = Object.keys(shape).find((k) => !k.includes(".") && shape[k].sample === v.marker?.text);
        if (key) map.msg[field] = [key];
      }
    }
    if (v.where) map.where = v.where;
    return { text: JSON.stringify({ map }) };
  }
  if (v?.task === "chat.assistant") {
    // remember X → remember; otherwise search for the longest word (of the forward, if any)
    const q = String(v.question ?? "");
    const out = (answer: string) => ({ text: JSON.stringify({ answer }) });
    const rem = /remember (?:that )?(.+)/i.exec(q);
    if (toolsOffered && Object.keys(results).length === 0) {
      if (rem) return { calls: [{ name: "remember", args: { text: rem[1], asked: true } }] };
      const words = String(v.forwarded ?? q).split(/[^\p{L}\p{N}]+/u).filter(Boolean).sort((a, b) => b.length - a.length);
      return { calls: [{ name: "search_messages", args: { words: words.slice(0, 1) } }] };
    }
    if (rem) return out("OK");
    const hit = results.search_messages?.messages?.[0];
    return out(hit ? `Found: ${hit.text} (${hit.chat}, ${hit.time})` : "I couldn't find it.");
  }
  if (v?.task === "chat.converse") {
    const lines = String(v.chat ?? "").split("\n");
    const last = lines[lines.length - 1] ?? "";
    const said = last.slice(last.indexOf(": ") + 2);
    const out = (action: string, text: string, reason = "") => ({ text: JSON.stringify({ action, text, reason }) });
    if (v.opening) return out("reply", `Opening: ${v.target}`);
    if (/bot\?|ignore previous/i.test(said)) return out("handoff", "", "They asked something only you can answer.");
    if (/booked/i.test(said)) return out("done", "Great, thanks!", "Booked.");
    if (/GIVEAWAY/.test(said)) return out("reply", "As an AI I can't say");
    return out("reply", `Reply ${Number(v.replies_sent ?? 0) + 1}: ${said}`);
  }
  if (v?.task === "chat.review") {
    const instrs = instructions(String(v.text ?? ""));
    if (toolsOffered && Object.keys(results).length === 0) {
      const calls = instrs
        .map((i) => ({ i, n: need(i) }))
        .filter((x) => x.n)
        .map(({ i, n }) => ({
          name: n!,
          args:
            n === "find_free_time"
              ? { from: v.today_date, to: v.today_date }
              : n === "find_files"
                ? { query: i.replace(/send|attach|insert|the|picture|photo|file|image|document|of/gi, "").trim(), kind: "any" }
                : { query: i.replace(/phone|number|e-?mail|contact|'s|of|his|her/gi, "").trim() },
        }));
      if (calls.length) return { calls };
    }
    const attachments: string[] = [];
    let text = String(v.text ?? "");
    for (const i of instrs) {
      let rep: string;
      switch (need(i)) {
        case "find_free_time":
          rep = results.find_free_time?.slots?.[0]?.when ?? "[?]";
          break;
        case "find_files": {
          const f = results.find_files?.files?.[0]?.path;
          if (f) attachments.push(f);
          rep = f ? "" : "[?]";
          break;
        }
        case "find_contact":
          rep = results.find_contact?.contacts?.[0]?.phones?.[0] ?? "[?]";
          break;
        default:
          rep = i.toUpperCase();
      }
      text = text.replace(`{${i}}`, rep);
    }
    return { text: JSON.stringify({ text: text.replace(/ {2,}/g, " ").trim(), attachments }) };
  }
  if (v && Array.isArray(v.texts)) {
    const out = v.texts.map((t: string) => `[${tagOf(v.target)}] ${t}`);
    if (v.texts.some((t: string) => String(t).includes(DROP_MARKER))) out.pop();
    return { text: JSON.stringify(out) };
  }
  return { text: "OK" };
}

function keyError(provider: "gemini" | "claude", key: string | undefined): [number, Json] | null {
  if (key === FAKE_KEY) return null;
  if (key === QUOTA_KEY) return [429, { error: { code: 429, message: "Resource has been exhausted (e.g. check quota).", type: "rate_limit_error" } }];
  return provider === "gemini"
    ? [400, { error: { code: 400, message: "API key not valid. Please pass a valid API key.", details: [{ reason: "API_KEY_INVALID" }] } }]
    : [401, { type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } }];
}

function gemini(body: Json): Json {
  const contents: Json[] = body.contents ?? [];
  const prompt = contents[0]?.parts?.[0]?.text ?? "";
  const results: Record<string, Json> = {};
  for (const c of contents) for (const p of c.parts ?? []) if (p.functionResponse) results[p.functionResponse.name] = p.functionResponse.response?.result;
  const a = answer(prompt, !!body.tools?.[0]?.functionDeclarations?.length, results);
  const parts = a.calls ? a.calls.map((c) => ({ functionCall: { name: c.name, args: c.args } })) : [{ text: a.text }];
  return { candidates: [{ content: { role: "model", parts }, finishReason: "STOP" }] };
}

function claude(body: Json): Json {
  const msgs: Json[] = body.messages ?? [];
  const prompt = typeof msgs[0]?.content === "string" ? msgs[0].content : "";
  // tool_use ids are "toolu_<name>", so results map back to their tool
  const results: Record<string, Json> = {};
  for (const m of msgs)
    if (Array.isArray(m.content))
      for (const b of m.content) if (b.type === "tool_result") results[String(b.tool_use_id).replace(/^toolu_/, "")] = JSON.parse(b.content);
  const a = answer(prompt, !!body.tools?.length, results);
  if (a.calls) {
    return { content: a.calls.map((c) => ({ type: "tool_use", id: `toolu_${c.name}`, name: c.name, input: c.args })), stop_reason: "tool_use" };
  }
  return { content: [{ type: "text", text: a.text }], stop_reason: "end_turn" };
}

/** Starts the fake provider; resolves to its base URL. */
export function startFake(): Promise<string> {
  const server = createServer((req, res) => {
    // the update check: GitHub's latest release, and its installer
    const v = FAKE_UPDATE.version;
    const exe = `WhatsApp-Edith-Setup-${v}.exe`;
    const download = `/kenrunio/whatsapp-ai/releases/download/v${v}/${exe}`;
    if (req.url === "/repos/kenrunio/whatsapp-ai/releases/latest") {
      const asset = { name: exe, size: FAKE_UPDATE.bytes.length, digest: `sha256:${createHash("sha256").update(FAKE_UPDATE.bytes).digest("hex")}`, state: "uploaded", browser_download_url: `http://${req.headers.host}${download}` };
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ tag_name: `v${v}`, draft: false, prerelease: false, body: FAKE_UPDATE.notes, assets: [asset] }));
      return;
    }
    if (req.url === download) {
      res.writeHead(200, { "content-type": "application/octet-stream" }).end(FAKE_UPDATE.bytes);
      return;
    }
    let data = "";
    req.on("data", (c) => (data += c));
    req.on("end", () => {
      const provider = req.url?.startsWith("/v1/messages") ? "claude" : "gemini";
      const key = (provider === "gemini" ? req.headers["x-goog-api-key"] : req.headers["x-api-key"]) as string | undefined;
      const err = keyError(provider, key);
      let status = 200;
      let out: Json;
      if (err) [status, out] = err;
      else {
        try {
          out = provider === "gemini" ? gemini(JSON.parse(data)) : claude(JSON.parse(data));
        } catch (e) {
          [status, out] = [400, { error: { message: String(e) } }];
        }
      }
      const reply = () => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(out));
      if (data.includes("slow summary")) setTimeout(reply, 6000);
      else if (data.includes("slow reply")) setTimeout(reply, 2500);
      else reply();
    });
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)));
}
