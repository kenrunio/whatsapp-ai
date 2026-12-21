// The AI assistant's memory: one markdown document, kept encrypted in the app's data folder and shown
// (and edited) in Personal Settings as markdown. Three parts:
//   ## About me                  — what he writes himself: always given to the assistant, his words
//   ## You asked me to remember  — notes he asked for ("remember that…"): his words
//   ## Noted from your chats     — what the assistant noted from search results: other people's words
// A note is one bullet line; a note's own text can't start a heading or a new bullet.

export type NoteKind = "asked" | "learned";
export interface MemoryNote {
  id: number;
  text: string;
  kind: NoteKind;
}

export interface MemoryStore {
  read(): string | null;
  write(markdown: string): void;
}

export const MAX_MEMORY_DOC = 60_000;

const ABOUT = "About me";
const ASKED = "You asked me to remember";
const LEARNED = "Noted from your chats";

type Part = "about" | "asked" | "learned" | "other";
const partOf = (heading: string): Part => {
  const h = heading.toLowerCase();
  if (h.startsWith("about")) return "about";
  if (h.includes("asked")) return "asked";
  if (h.includes("noted") || h.includes("learned")) return "learned";
  return "other";
};

/** One line, no markdown structure of its own. */
const oneLine = (s: string) => s.replace(/\s+/g, " ").replace(/^[#\-*>\s]+/, "").trim();

export class Memory {
  constructor(
    private store: MemoryStore,
    private name: () => string,
    /** notes 1.3.0 kept in the archive, moved in the first time; null = the archive isn't open (try later) */
    private legacy?: () => { text: string; kind: NoteKind }[] | null,
  ) {}

  private doc(): { about: string; notes: { text: string; kind: NoteKind }[] } {
    let md = this.store.read();
    if (md === null) {
      const old = this.legacy ? this.legacy() : [];
      const fresh = { about: "", notes: (old ?? []).map((n) => ({ text: oneLine(n.text), kind: n.kind })).filter((n) => n.text) };
      // the old notes can't be read yet: nothing written, so they are moved in once they can
      if (old) this.save(fresh);
      return fresh;
    }
    const about: string[] = [];
    const notes: { text: string; kind: NoteKind }[] = [];
    let part: Part = "other";
    for (const raw of md.replace(/\r/g, "").split("\n")) {
      const line = raw.trimEnd();
      const h = /^##\s+(.+)$/.exec(line);
      if (h) {
        part = partOf(h[1]);
        continue;
      }
      if (/^#\s/.test(line)) continue;
      const bullet = /^\s*[-*]\s+(.+)$/.exec(line);
      if ((part === "asked" || part === "learned") && bullet) notes.push({ text: oneLine(bullet[1]), kind: part });
      else if (part === "about" || part === "other") about.push(line);
    }
    return { about: about.join("\n").trim(), notes: notes.filter((n) => n.text) };
  }

  private save(d: { about: string; notes: { text: string; kind: NoteKind }[] }) {
    this.store.write(this.render(d));
  }

  private render(d: { about: string; notes: { text: string; kind: NoteKind }[] }): string {
    const list = (k: NoteKind) => d.notes.filter((n) => n.kind === k).map((n) => `- ${n.text}`).join("\n");
    const md = [`# What ${this.name() || "the assistant"} remembers`, `## ${ABOUT}`, d.about, `## ${ASKED}`, list("asked"), `## ${LEARNED}`, list("learned")]
      .filter((s, i) => s || i % 2 === 1)
      .join("\n\n")
      .replace(/\n{3,}/g, "\n\n");
    return `${md.trim()}\n`;
  }

  markdown(): string {
    const d = this.doc();
    return this.store.read() ?? this.render(d);
  }

  setMarkdown(md: string) {
    if (md.length > MAX_MEMORY_DOC) throw new Error("The memory is too long: shorten it.");
    this.store.write(md.replace(/\r/g, ""));
    // written back in the usual shape
    this.save(this.doc());
  }

  about(): string {
    return this.doc().about;
  }

  notes(): MemoryNote[] {
    return this.doc().notes.map((n, i) => ({ id: i + 1, ...n }));
  }

  addNote(text: string, kind: NoteKind): MemoryNote {
    const d = this.doc();
    const t = oneLine(text);
    // from now on the document is the memory
    if (!t) throw new Error("Nothing to remember.");
    d.notes.push({ text: t, kind });
    this.save(d);
    return this.notes().filter((n) => n.text === t && n.kind === kind).at(-1)!;
  }

  /** Forget the note with this text (ids move as notes go, so a tool call names the text). */
  removeText(text: string): boolean {
    const d = this.doc();
    const i = d.notes.findIndex((n) => n.text === oneLine(text));
    if (i < 0) return false;
    d.notes.splice(i, 1);
    this.save(d);
    return true;
  }

  removeNote(id: number): boolean {
    const d = this.doc();
    if (id < 1 || id > d.notes.length) return false;
    d.notes.splice(id - 1, 1);
    this.save(d);
    return true;
  }
}
