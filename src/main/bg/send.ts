// Sending for the assistant and the summary: WhatsApp's own send (src/preload/internals.ts), and only
// when that function is gone after a WhatsApp update, the screen (src/preload/screensend.ts). Never
// after a timeout or a send that didn't read back: the message may have gone out, and a second copy
// on screen is worse than none.

import type { BgChat, Health } from "../../shared/bg";

export interface SendReader {
  call<T>(op: string, ...args: unknown[]): Promise<T>;
  health(): Promise<Health>;
}

export function fallbackSender(reader: SendReader, screen: (chatName: string, text: string, chatId: string) => Promise<boolean>, nameOf: (chatId: string) => string) {
  return {
    call: async <T>(op: string, ...args: unknown[]): Promise<T> => {
      if (op !== "sendText") return reader.call<T>(op, ...args);
      try {
        return await reader.call<T>(op, ...args);
      } catch (e) {
        const h = await reader.health().catch(() => null);
        if (h?.actions?.sendText !== false) throw e;
        const [chatId, text] = args as [string, string];
        const chats = await reader.call<BgChat[]>("chats").catch(() => [] as BgChat[]);
        const name = chats.find((c) => c.id === chatId)?.name || nameOf(chatId);
        if (name && (await screen(name, text, chatId))) return "" as T;
        throw e;
      }
    },
  };
}
