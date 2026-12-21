// WhatsApp Web's chat list fills in over the first seconds after it loads, and not always in one go: a few
// chats can be there first and the rest seconds later (21 December 2026: 10 of 960, which a phone pass took
// for all of them and "finished"). Work that goes over every chat waits here for the list to hold still, and
// to be about as long as what is already kept.

export interface SettledOpts {
  /** chats already kept (0 on a first start): the list isn't taken as whole while it has under half of them */
  known: number;
  sleep?: (ms: number) => Promise<void>;
  /** looks, 2 seconds apart, before giving up with what there is (default 60: two minutes) */
  tries?: number;
}

/** How many chats the list holds once it has held still for three looks; after `tries`, what it has. */
export async function chatListSettled(count: () => Promise<number>, o: SettledOpts): Promise<number> {
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let last = -1;
  let same = 0;
  let n = 0;
  for (let i = 0; i < (o.tries ?? 60); i++) {
    n = await count().catch(() => 0);
    same = n === last ? same + 1 : 0;
    last = n;
    if (n > 0 && same >= 2 && n >= o.known * 0.5) return n;
    await sleep(2000);
  }
  return n;
}
