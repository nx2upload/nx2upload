import electron = require("electron");
const { contextBridge, ipcRenderer, webUtils } = electron;
contextBridge.exposeInMainWorld("nx2", {
  call: (method: string, ...args: unknown[]) => ipcRenderer.invoke("nx2:call", method, args),
  onState: (fn: (s: unknown) => void) => { const h = (_e: unknown, s: unknown): void => fn(s); ipcRenderer.on("nx2:state", h); return () => { ipcRenderer.off("nx2:state", h); }; },
  pathOf: (f: File) => webUtils.getPathForFile(f),
  platform: process.platform,
  language: process.argv.find((a) => a.startsWith("--user-language="))?.slice(16) ?? "",
});
