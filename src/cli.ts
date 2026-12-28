#!/usr/bin/env node
// nx2upload CLI — exercises the s2xfer transport against a live console.
// Phase 0 tool: discover, browse, transfer. No install/NAND operations (see docs/SAFETY.md).

import fs from "node:fs";
import path from "node:path";
import { createWriteStream, createReadStream, statSync } from "node:fs";
import { S2xferClient } from "./transport/s2xfer.js";
import { SshControl } from "./transport/ssh.js";
import { discover } from "./transport/discovery.js";
import { EntryType } from "./transport/types.js";

const HELP = `nx2upload — s2xfer CLI (Phase 0)

Usage:
  nx2upload discover
  nx2upload <host> hello
  nx2upload <host> ls <sdPath>
  nx2upload <host> stat <sdPath>
  nx2upload <host> get <sdPath> <localFile>
  nx2upload <host> put <localFile> <sdPath>      (resumable, CRC-verified)
  nx2upload <host> mkdir <sdPath>
  nx2upload <host> rm <sdPath> [--recursive]
  nx2upload <host> mv <sdPathOld> <sdPathNew>
  nx2upload <host> hash <sdPath>
  nx2upload <host> sh <command...>              (sshd control shell, :2222)
  nx2upload <host> launch <sdPath>              (start an app/game via BreRun)

Notes:
  - sdPath is absolute, relative to the SD root, e.g. /switch/app.nro
  - host is the console IP; find it with "discover" or the s2xfer/ftpd on-screen line.
`;

function human(n: number): string {
  const u = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(i ? 2 : 0)} ${u[i]}`;
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  if (argv.length === 0 || argv[0] === "-h" || argv[0] === "--help") {
    process.stdout.write(HELP);
    return;
  }

  if (argv[0] === "discover") {
    const devs = await discover({ timeoutMs: 2500 });
    if (devs.length === 0) {
      console.log("No devices found. Is the s2xfer app open on the console, on this LAN?");
      return;
    }
    for (const d of devs) {
      console.log(`${d.host}:${d.port}  ver=${d.version ?? "?"}  busy=${d.busy ? "yes" : "no"}`);
    }
    return;
  }

  const host = argv[0];
  const cmd = argv[1];

  // SSH control channel commands (:2222) — separate from the s2xfer file transport.
  if (cmd === "sh" || cmd === "launch") {
    const ssh = new SshControl({ host });
    await ssh.connect();
    try {
      if (cmd === "sh") {
        const r = await ssh.run(argv.slice(2).join(" "));
        if (r.stdout) process.stdout.write(r.stdout + "\n");
        if (r.stderr) process.stderr.write(r.stderr + "\n");
      } else {
        const r = await ssh.launch(argv[2]);
        console.log(r.stdout || "(launch issued)");
      }
    } finally {
      ssh.close();
    }
    return;
  }

  const client = new S2xferClient({ host });
  await client.connect();
  try {
    switch (cmd) {
      case "hello": {
        const h = await client.hello();
        console.log(`proto=${h.proto}  free=${human(h.freeBytes)}  info=${h.info}`);
        break;
      }
      case "ls": {
        const sd = argv[2];
        const entries = await client.list(sd, argv.includes("--recursive"));
        for (const e of entries) {
          const tag = e.type === EntryType.Dir ? "d" : "-";
          console.log(`${tag}  ${human(e.size).padStart(10)}  ${e.name || "."}`);
        }
        break;
      }
      case "stat": {
        const s = await client.stat(argv[2]);
        console.log(`type=${EntryType[s.type]}  size=${human(s.size)} (${s.size})`);
        break;
      }
      case "get": {
        const [sd, local] = [argv[2], argv[3]];
        const sink = createWriteStream(local);
        const n = await client.get(sd, sink);
        await new Promise((r) => sink.end(r));
        console.log(`pulled ${human(n)} → ${local}`);
        break;
      }
      case "put": {
        const [local, sd] = [argv[2], argv[3]];
        const size = statSync(local).size;
        const src = createReadStream(local);
        let last = 0;
        const res = await client.put(sd, src, size, {
          onProgress: (sent) => {
            const pct = Math.floor((sent / size) * 100);
            if (pct !== last) {
              last = pct;
              process.stdout.write(`\r  ${pct}%  ${human(sent)}/${human(size)}   `);
            }
          },
        });
        process.stdout.write("\n");
        console.log(`uploaded ${human(res.bytesReceived)}  crc32=${res.crc32.toString(16)}`);
        break;
      }
      case "mkdir":
        await client.mkdir(argv[2]);
        console.log("ok");
        break;
      case "rm": {
        const n = await client.del(argv[2], argv.includes("--recursive"));
        console.log(`removed ${n} entr${n === 1 ? "y" : "ies"}`);
        break;
      }
      case "mv":
        await client.rename(argv[2], argv[3]);
        console.log("ok");
        break;
      case "hash": {
        const h = await client.hash(argv[2]);
        console.log(`crc32=${h.crc32.toString(16)}  size=${human(h.size)}`);
        break;
      }
      default:
        process.stdout.write(HELP);
    }
  } finally {
    await client.close();
  }
}

main().catch((e) => {
  console.error(`error: ${e instanceof Error ? e.message : e}`);
  process.exit(1);
});

// silence unused import warning for environments that tree-shake
void fs;
void path;
