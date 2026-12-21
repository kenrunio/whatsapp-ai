// Quitting from the taskbar: the button's right-click menu (Windows jump list) has "Quit WhatsApp Edith",
// which starts the app with --quit; the running app hears of it as a second instance and quits.

export const QUIT_ARG = "--quit";

export const wantsQuit = (argv: string[]) => argv.includes(QUIT_ARG);
