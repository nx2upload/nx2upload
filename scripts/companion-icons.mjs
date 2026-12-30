// Makes plugin/app/icons.h, the menu icons of nx2upload Companion, from the desktop app's own (src/ui/icons.tsx).
// Run it after one of them changes: node scripts/companion-icons.mjs
import { readFileSync, writeFileSync } from "node:fs";
const MENU = ["home", "games", "library", "store", "plugins", "log", // in the order of the pages in plugin/app/app.c
  "play", "files", "trash", "info", "download", "update", "clock"]; // and of the buttons there (I_PLAY and so on)
const source = readFileSync("src/ui/icons.tsx", "utf8");
/** The path as lines between points: curves become short lines. */
function lines(d) {
  const t = d.match(/[a-z]|-?(?:\d+\.?\d*|\.\d+)/gi), all = []; let i = 0, x = 0, y = 0, c = "", at;
  const n = () => Number(t[i++]), go = (a, b) => { x = a; y = b; at.push([x, y]); };
  while (i < t.length) {
    if (/[a-z]/i.test(t[i])) c = t[i++];
    const r = c === c.toLowerCase(), X = r ? x : 0, Y = r ? y : 0;
    switch (c.toUpperCase()) {
      case "M": at = []; all.push(at); go(X + n(), Y + n()); c = r ? "l" : "L"; break;
      case "L": go(X + n(), Y + n()); break;
      case "H": go(X + n(), y); break;
      case "V": go(x, Y + n()); break;
      case "Z": go(...at[0]); break;
      case "A": {
        let rx = n(); n(); n(); const large = n(), sweep = n(), ex = X + n(), ey = Y + n(), sx = x, sy = y; // circles only
        const h = Math.hypot(ex - sx, ey - sy) / 2; rx = Math.max(rx, h);
        const k = Math.sqrt(rx * rx - h * h) / (2 * h) * (large === sweep ? -1 : 1), cx = (sx + ex) / 2 - k * (ey - sy), cy = (sy + ey) / 2 + k * (ex - sx);
        const a = Math.atan2(sy - cy, sx - cx); let turn = Math.atan2(ey - cy, ex - cx) - a;
        if (sweep && turn < 0) turn += 2 * Math.PI; if (!sweep && turn > 0) turn -= 2 * Math.PI;
        const steps = Math.max(2, Math.ceil(Math.abs(turn) / 0.35));
        for (let s = 1; s < steps; s++) go(cx + rx * Math.cos(a + turn * s / steps), cy + rx * Math.sin(a + turn * s / steps));
        go(ex, ey); break;
      }
      default: throw new Error(`"${c}" in a path is not supported`);
    }
  }
  return all;
}
const icons = MENU.map((name) => {
  const d = new RegExp(`^  ${name}: "([^"]+)"`, "m").exec(source)?.[1];
  if (!d) throw new Error(`No icon "${name}"`);
  const s = lines(d).flatMap((p) => p.slice(1).map((q, i) => [...p[i], ...q].map((v) => Math.round(v * 100))));
  return `  { ${s.length}, (const short[]){ // ${name}\n${s.map((q) => `    ${q.join(", ")},`).join("\n")}\n  } },`;
});
writeFileSync("plugin/app/icons.h", `// Made by scripts/companion-icons.mjs from src/ui/icons.tsx: lines from x, y to x, y, in hundredths of a 24 px grid.\nstatic const struct { int count; const short *at; } ICONS[] = {\n${icons.join("\n")}\n};\n`);
