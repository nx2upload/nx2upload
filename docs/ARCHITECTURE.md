# Architecture

    window (React, sandboxed)          src/ui
      | one IPC call: method + arguments
    Electron main process              src/desktop    api.ts lists everything the window can do
      |
    core                               src/core       queue, verified transfers, guards,
      |                                               library, plugins, backups
    transports                         src/transport
      frame.ts  nx2d :28290, s2xfer :28280
      sw2.ts    SW2Transfer :6967
      ftp.ts    ftpd :5000
      ssh.ts    makes the key for the helper's own SSH server
      |
    console                            plugin         nx2d, a kaiHEN plugin

- **Choice of transport:** the helper, then SW2Transfer, s2xfer and FTP. All but s2xfer allow several
  connections, so browsing works during a transfer. s2xfer serves one client; browsing waits.
- **Queue:** one file at a time. It is saved to disk, and comes back paused after a restart.
  Lost connections are retried with a growing delay, and resume.
- **Resume:** the partial file may come from different data, so a resumed upload is compared in
  full before it replaces anything.
- **Plugin:** `server.c` is portable. `platform_switch.c` and `platform_host.c` implement the same
  small interface, so the server runs on a computer (`make -C plugin host`) with the address and
  undefined-behaviour sanitizers.
- **Mods:** KaiMods' C files, unchanged in `vendor/kaimods`, are compiled to WebAssembly together
  with a small C library in `engine/` (`node scripts/engine.mjs`, output in `src/core/generated`).
  They run on this computer against a model of the SD card (`src/core/sdplan.ts`). What they would
  change becomes a list of steps, which then runs on the real card with checks. The records are
  KaiMods' own, so the console app and this one manage the same mods.
- **Trash:** `/switch/nx2upload/data/trash/<time>/<n>/<name>`, with an `info.json` that says where each item was
  (`src/core/trash.ts`).
- **Agent access:** `src/core/agent.ts` serves a list of read-only tools as HTTP and MCP. The list is in
  `api.ts`.
- **Window security:** context isolation, sandbox, a strict content policy, no navigation. The
  main process checks every argument, and sends access tokens to no window.

Icons: `src/ui/icons.tsx` holds the interface set. The app icon is `build/icon.svg`; after a change,
run `npx electron scripts/icon.mjs` to redraw the PNG, ICO and ICNS files next to it.
