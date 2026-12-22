// The Google client file a person makes for their own copy (README: "Connecting Google Calendar,
// Contacts and Gmail"): the check when one is picked or dropped, and the pages of Google's console
// that the Set up Google guide in Personal Settings opens.

/** Throws, saying what to do, unless `text` is the JSON of a "Desktop app" OAuth client. */
export function checkClientFile(text: string): void {
  const no = new Error("That isn't a Google client file. Use the JSON downloaded when you created the Desktop app client.");
  if (text.length > 65_536) throw no;
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    throw no;
  }
  if (!v || typeof v !== "object") throw no;
  const o = v as Record<string, unknown>;
  if (o.type === "service_account") throw new Error('That is a service account key. In Google Cloud, create a client of type "Desktop app" and use its file.');
  if (o.web && !o.installed) throw new Error('That client is a "Web application". In Google Cloud, create a client of type "Desktop app" and use its file.');
  const inner = (o.installed ?? o) as Record<string, unknown>;
  const id = inner.client_id ?? inner.clientId;
  const secret = inner.client_secret ?? inner.clientSecret;
  if (typeof id !== "string" || !id || typeof secret !== "string" || !secret) throw no;
}

/** The guide's pages, by step: turn on the three APIs (in a new or existing project), name the app,
 *  add yourself as a test user, create the client. The paths are the ones Google's own Workspace guides
 *  link to (read 22 December 2026). */
export const GOOGLE_SETUP_LINKS = [
  "https://console.cloud.google.com/flows/enableapi?apiid=calendar-json.googleapis.com,people.googleapis.com,gmail.googleapis.com",
  "https://console.cloud.google.com/auth/branding",
  "https://console.cloud.google.com/auth/audience",
  "https://console.cloud.google.com/auth/clients",
] as const;
