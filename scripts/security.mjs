import { execFileSync } from "node:child_process";
import { lstat, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { findCredentialTypes } from "../server/secrets.mjs";
import { loadProjectEnvironment } from "../server/config.mjs";

loadProjectEnvironment();
const root = fileURLToPath(new URL("../", import.meta.url));
const files = [...new Set(execFileSync("git", [
  "ls-files", "--cached", "--others", "--exclude-standard", "-z",
], { cwd: root, encoding: "utf8" }).split("\0").filter(Boolean))];
const knownSecrets = [process.env.SUPABASE_SECRET_KEY, process.env.SUPABASE_SERVICE_ROLE_KEY];
let failures = 0, scanned = 0;
for (const path of files) {
  const url = resolve(root, path);
  let info;
  try { info = await lstat(url); }
  catch (error) { if (error.code === "ENOENT") continue; throw error; }
  const findings = [];
  if (/(?:^|\/)(?:\.env(?:\..+)?|\.pgpass|[^/]+\.(?:pem|key|p12|pfx))$/i.test(path) && !path.endsWith(".env.example"))
    findings.push("private credential file must stay out of Git");
  if (info.isSymbolicLink()) findings.push("symbolic link requires manual review");
  else if (info.isFile()) {
    scanned++;
    findings.push(...findCredentialTypes(await readFile(url, "utf8"), knownSecrets));
  }
  if (findings.length) {
    failures++;
    console.error(`${path}: ${findings.join(", ")} (values hidden)`);
  }
}
if (failures) {
  console.error(`Credential check failed for ${failures} file(s).`);
  process.exitCode = 1;
} else console.log(`Credential check passed for ${scanned} versionable files.`);
