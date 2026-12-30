// JSON files in the app's data folder.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export class JsonStore<T> {
  readonly path: string;
  constructor(dir: string, name: string, private readonly fallback: T) { this.path = join(dir, name); }
  load(): T {
    try { return JSON.parse(readFileSync(this.path, "utf8")) as T; } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") try { renameSync(this.path, this.path + ".bad"); } catch { /* unreadable: start afresh */ }
      return structuredClone(this.fallback);
    }
  }
  save(v: T): void {
    mkdirSync(dirname(this.path), { recursive: true });
    writeFileSync(this.path + ".tmp", JSON.stringify(v, null, 2), { mode: 0o600 }); // consoles.json holds access tokens
    renameSync(this.path + ".tmp", this.path);
  }
}

export interface ConsoleProfile {
  host: string;
  name: string;
  token: string | null; // access token of the helper
  sshKey: string | null; // accepted host-key fingerprint
  lastSeen: number;
  /** Where FTP answers, when it is not the ftpd plugin's port. */ ftpPort?: number;
  /** This computer's SSH key was put on it once. Turned off later, it is not put there again. */ sshPaired?: boolean;
  /** Apps on it that the store can update, when they were last compared. */ updates?: number;
  /** The user does not want to be asked about the helper on this console. */ noHelperOffer?: boolean;
}
export interface Settings {
  downloadDir: string;
  backupDir: string;
  sshKeyPath: string;
  prefer: "auto" | "nx2d" | "s2xfer" | "sw2" | "ftp";
  ftpReadBack: boolean;
  retries: number;
  showTemp: boolean;
  libraryFolders: string[];
  /** Copy new save exports whenever the console is connected. */
  /** Not "autoSaves": up to 0.1.3 that copied the exports of other save managers, and an "off" for it is not one for this. */ backupSaves: boolean;
  /** Keep the console from sleeping while this app is connected through the helper. */
  stayAwake: boolean;
  theme: "system" | "light" | "dark";
  /** Look for new versions of this app. */ autoUpdate: boolean;
  /** The version that the user does not want to hear about. */ updateIgnored: string;
  /** Let programs on this computer read the console through this app. */ agent: boolean;
}
