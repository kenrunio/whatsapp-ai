import { contextBridge, ipcRenderer } from "electron";

import { CH } from "../shared/ipc";

const call = (ch: string) => (...args: unknown[]) => ipcRenderer.invoke(ch, ...args);

contextBridge.exposeInMainWorld("settingsApi", {
  get: call(CH.sGet),
  set: call(CH.sSet),
  setKey: call(CH.sSetKey),
  testAi: call(CH.sTestAi),
  listModels: call(CH.sListModels),
  importGoogleClient: call(CH.sImportGoogle),
  importGoogleClientText: call(CH.sImportGoogleText),
  openGoogleStep: call(CH.sOpenGoogleStep),
  googleSignIn: call(CH.sGoogleSignIn),
  googleSignOut: call(CH.sGoogleSignOut),
  addFolder: call(CH.sAddFolder),
  cliStatus: call(CH.sCliStatus),
  codexStatus: call(CH.sCodexStatus),
  copyCliCmd: call(CH.sCopyCliCmd),
  openCliGuide: call(CH.sOpenCliGuide),
  deleteArchive: call(CH.sArchiveDelete),
  phoneContinue: call(CH.sArchivePhoneContinue),
  createAssistant: call(CH.sAssistantCreate),
  memory: call(CH.sMemoryGet),
  saveMemory: call(CH.sMemorySave),
  updateCheck: call(CH.sUpdateCheck),
  updateInstall: call(CH.sUpdateInstall),
  updateLater: call(CH.sUpdateLater),
  updateSkip: call(CH.sUpdateSkip),
  summary: call(CH.sumGet),
  saveSummary: call(CH.sumSave),
  summarizeNow: call(CH.sumNow),
  createSummaryGroup: call(CH.sumCreateGroup),
  onGoto: (fn: (section: string) => void) => ipcRenderer.on(CH.sGoto, (_e, s) => fn(String(s))),
  onSummaryDone: (fn: (o: unknown) => void) => ipcRenderer.on(CH.sumDone, (_e, o) => fn(o)),
});
