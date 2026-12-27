import { lstat, mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadProjectEnvironment, readConfiguration, configurationModule } from "../server/config.mjs";
import { publicAssets } from "../server/public-assets.mjs";
import { assertNoCredentials } from "../server/secrets.mjs";
import { renderPage } from "../server/policy.mjs";

export async function buildSite({
  root = fileURLToPath(new URL("../", import.meta.url)), config = readConfiguration(),
} = {}) {
  root = await realpath(root);
  const output = resolve(root, "dist");
  await rm(output, { recursive: true, force: true });
  const assets = new Map();
  for (const path of publicAssets) {
    let body;
    if (path === "src/config.js") body = configurationModule(config);
    else {
      const file = resolve(root, path);
      if (!(await lstat(file)).isFile() || !(await realpath(file)).startsWith(root + sep))
        throw Error(`Refusing to publish linked asset: ${path}`);
      body = await readFile(file);
    }
    if (path === "index.html") body = renderPage(body, config);
    assertNoCredentials(body, path, [config.supabaseSecretKey]);
    assets.set(path, body);
  }
  for (const [path, body] of assets) {
    const file = resolve(output, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, body);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  loadProjectEnvironment();
  const config = readConfiguration();
  await buildSite({ config });
  if (!config.supabaseUrl)
    console.warn("Set SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY before publishing.");
  console.log("Built the static site in dist/");
}
