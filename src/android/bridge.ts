// What the preload script is on a computer: the page's way to the core, and the core's way to Android.
interface Native { ask(id: string, op: string, arg: string): void }
interface Win { nx2: unknown; NX2Android?: Native; nx2told(id: string, value: unknown): void; nx2back(): boolean }
const w = window as unknown as Win;
const post = (path: string, v: unknown): Promise<Response> => fetch(path, { method: "POST", body: JSON.stringify(v) });
const states = new Set<(s: unknown) => void>();
const line = new EventSource("/state");
line.addEventListener("state", (e) => { const s: unknown = JSON.parse((e as MessageEvent<string>).data); for (const f of states) f(s); });
line.addEventListener("ask", (e) => { const a = JSON.parse((e as MessageEvent<string>).data) as { id: string; op: string; arg: string }; w.NX2Android?.ask(a.id, a.op, a.arg); });
/** The strip with the pages follows the page that is open. */
document.addEventListener("click", () => setTimeout(() => document.querySelector(".nav[aria-current]")?.scrollIntoView({ inline: "center", block: "nearest" }), 60));
w.nx2told = (id, value) => { void post("/told", { id, value }); };
/** Android's Back: closes what is open. False: nothing was, so the app goes to the background. */
w.nx2back = () => {
  if (!document.querySelector("[role=dialog], [role=alertdialog], [role=menu]")) return false;
  (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  return true;
};
w.nx2 = {
  call: async (method: string, ...args: unknown[]) => {
    let r: Response;
    try { r = await post("/call", [method, args.map((a) => (a === undefined ? { nx2none: 1 } : a))]); } catch { return { error: "The app was stopped by Android. Close it and open it again." }; }
    return r.ok ? (r.json() as Promise<unknown>) : { error: `The app did not answer (${r.status}).` };
  },
  onState: (f: (s: unknown) => void) => { states.add(f); return () => { states.delete(f); }; },
  pathOf: () => "",
  platform: "android",
  language: navigator.language,
};
