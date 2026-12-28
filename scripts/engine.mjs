// Compiles KaiMods' code, unmodified, to WebAssembly: node scripts/engine.mjs
// Needs clang with the wasm32 target and wasm-ld (Homebrew: llvm and lld). The result is part of
// the source tree, so only a change to engine/ or vendor/ needs this.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const tool = (name, places) => places.map((p) => join(p, name)).find(existsSync) ?? name;
const clang = process.env.WASM_CLANG ?? tool("clang", ["/opt/homebrew/opt/llvm/bin", "/usr/local/opt/llvm/bin"]);
const ld = process.env.WASM_LD ?? tool("wasm-ld", ["/opt/homebrew/bin", "/usr/local/bin"]);
const src = "vendor/kaimods/source", tmp = mkdtempSync(join(tmpdir(), "nx2-engine-"));
const flags = ["--target=wasm32-unknown-unknown", "-std=gnu11", "-Oz", "-nostdlibinc", "-fno-builtin", "-mbulk-memory", "-Wall", "-Wextra", "-Werror", "-Wno-format-truncation", "-Iengine/include", `-I${src}`];
try {
  const objs = [["engine/libc.c"], ["engine/mods.c"], [`${src}/mods.c`], [`${src}/convert.c`], [`${src}/ini.c`], [`${src}/gamefiles.c`],
    [`${src}/util.c`, "-DfilesEqual=unusedFilesEqual", "-DfileCopyChecked=unusedFileCopyChecked"]].map(([file, ...extra], i) => {
    const o = join(tmp, `${i}.o`);
    execFileSync(clang, [...flags, ...extra, "-c", file, "-o", o], { stdio: "inherit" });
    return o;
  });
  const out = join(tmp, "kaimods.wasm");
  execFileSync(ld, ["--no-entry", "--gc-sections", "--strip-all", "-z", "stack-size=1048576", "--stack-first", "--max-memory=1073741824", ...objs, "-o", out], { stdio: "inherit" });
  const b = readFileSync(out);
  mkdirSync("src/core/generated", { recursive: true });
  writeFileSync("src/core/generated/kaimods.ts", `// Made by scripts/engine.mjs from vendor/kaimods (GPL-2.0-or-later) and engine/. Do not edit.\nexport const KAIMODS_WASM = "${b.toString("base64")}";\n`);
  console.log(`kaimods.wasm: ${b.length} bytes, imports: ${WebAssembly.Module.imports(new WebAssembly.Module(b)).map((x) => x.name).join(" ")}`);
} finally { rmSync(tmp, { recursive: true, force: true }); }
