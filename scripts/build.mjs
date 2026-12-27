import { lstat, mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import { loadProjectEnvironment, readConfiguration, configurationModule } from "../server/config.mjs";
import { publicAssets, versionedAsset } from "../server/public-assets.mjs";
import { assertNoCredentials } from "../server/secrets.mjs";
import { renderPage } from "../server/policy.mjs";

export async function buildSite({
  root = fileURLToPath(new URL("../", import.meta.url)), config = readConfiguration(),
  requireConfiguration = process.env.GITHUB_ACTIONS === "true",
} = {}) {
  if (requireConfiguration && (!config.supabaseUrl || !config.supabasePublishableKey))
    throw Error("Deployment requires SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY. Set them in GitHub Actions repository variables or secrets.");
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
  // A configuration change also changes every module URL, so browsers cannot
  // reuse a previously cached module containing empty Supabase settings.
  const hash = createHash("sha256");
  for (const [path, body] of assets) hash.update(path).update("\0").update(body).update("\0");
  const version = hash.digest("hex").slice(0, 12);
  for (const [path, input] of [...assets]) {
    let body = input;
    if (path.endsWith(".js")) {
      body = String(body).replace(/(["'])(\.\/[\w-]+\.js)\1/g, (match, quote, reference) =>
        assets.has(`src/${reference.slice(2)}`)
          ? `${quote}${versionedAsset(reference, version)}${quote}` : match);
    } else if (path === "index.html") {
      body = String(body);
      for (const asset of publicAssets.filter(asset => asset !== "index.html"))
        body = body.replaceAll(`./${asset}`, `./${versionedAsset(asset, version)}`);
    }
    // Retain the original URLs for older cached pages during the transition.
    assets.set(path, body);
    if (path !== "index.html") assets.set(versionedAsset(path, version), body);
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
