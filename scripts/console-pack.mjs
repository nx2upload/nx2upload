// Makes release/console/, the files of the console pack as they lie on the SD card. Uses the same
// code as the app's own install. Run it after "npm run build", with the console programs in plugin/.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { CardTransport } from "../dist/transport/card.js";
import { packCard } from "../dist/core/plugins.js";
const root = "release/console";
rmSync(root, { recursive: true, force: true });
mkdirSync(`${root}/kaihen/bin`, { recursive: true });
await packCard(new CardTransport(root), "plugin");
rmSync(`${root}/config/nx2upload/token`); // every console gets its own: Companion makes it
rmSync(`${root}/kaihen/bin`, { recursive: true });
writeFileSync(`${root}/switch/nx2upload/README.txt`, `nx2uploader Companion for the SD card of a Switch 2 with kaiHEN.

1. Copy the folders config, kaihen and switch to the SD card and let them merge with the folders there.
2. Start kaiHEN and open nx2uploader Companion from the homebrew menu.
3. Undock the console, connect a USB cable at its bottom, and open nx2upload on your computer.

https://github.com/nx2upload/nx2upload
`);
