// Makes plugin/app/roots.h: the certificate authorities that nx2upload Companion trusts when it asks GitHub for
// updates. Only those that GitHub uses or has used, taken from Mozilla's list, which comes with Node.js.
// node scripts/companion-roots.mjs
import { writeFileSync } from "node:fs"; import { X509Certificate } from "node:crypto"; import { rootCertificates } from "node:tls";
const WANT = ["ISRG Root X1", "ISRG Root X2", "USERTrust RSA Certification Authority", "USERTrust ECC Certification Authority", "Sectigo Public Server Authentication Root E46", "Sectigo Public Server Authentication Root R46", "DigiCert Global Root G2", "DigiCert Global Root G3"];
const all = new Map(rootCertificates.map((c) => [/CN=(.+)/.exec(new X509Certificate(c).subject)?.[1], c]));
const out = WANT.map((n) => { const c = all.get(n); if (!c) throw new Error(`${n} is not in Node's list`); return `// ${n}, until ${new X509Certificate(c).validTo}\n${c.trim().split("\n").map((l) => `"${l}\\n"`).join("\n")}`; });
writeFileSync("plugin/app/roots.h", `// Made by scripts/companion-roots.mjs. Do not edit.\nstatic const char ROOTS[] =\n${out.join("\n")};\n`);
