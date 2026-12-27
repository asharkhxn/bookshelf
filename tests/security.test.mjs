import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, readdir, symlink, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { buildSite } from "../scripts/build.mjs";
import { publicAssets } from "../server/public-assets.mjs";
import { findCredentialTypes, assertNoCredentials } from "../server/secrets.mjs";
import { contentSecurityPolicy, renderPage } from "../server/policy.mjs";
import { requestDatabase } from "../src/database.js";

const secret = ["sb", "secret", "a".repeat(32)].join("_");
const config = {
  supabaseUrl: "https://example.supabase.co",
  supabasePublishableKey: "sb_publishable_test",
  supabaseSecretKey: secret,
};

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "bookshelf-build-security-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const path of publicAssets) {
    await mkdir(join(root, "src"), { recursive: true });
    await writeFile(join(root, path), path === "index.html"
      ? await readFile(new URL("../index.html", import.meta.url))
      : "public fixture");
  }
  return root;
}

test("credential detection distinguishes public keys and reports no matching values", () => {
  assert.deepEqual(findCredentialTypes(config.supabasePublishableKey), []);
  assert.deepEqual(findCredentialTypes(secret), ["Supabase secret key"]);
  const token = role => `eyJheader.${Buffer.from(JSON.stringify({ role })).toString("base64url")}.signature`;
  assert.deepEqual(findCredentialTypes(token("anon")), []);
  assert.deepEqual(findCredentialTypes(token("service_role")), ["service-role JWT"]);
  assert.deepEqual(findCredentialTypes(["-----BEGIN", "PRIVATE KEY-----"].join(" ")), ["private key"]);
  assert.deepEqual(findCredentialTypes(["postgresql://owner", "password@example.invalid/db"].join(":")), ["database password in URL"]);
  assert.throws(() => assertNoCredentials(secret, "src/app.js"), error => {
    assert.equal(error.message.includes(secret), false);
    return /Refusing to publish src\/app.js/.test(error.message);
  });
});

test("build publishes only approved assets and public configuration", async t => {
  const root = await fixture(t);
  await writeFile(join(root, ".env"), secret);
  await writeFile(join(root, "src/.env"), secret);
  await writeFile(join(root, "src/private.js"), secret);
  await buildSite({ root, config });
  assert.deepEqual((await readdir(join(root, "dist"))).sort(), ["index.html", "src"]);
  assert.deepEqual((await readdir(join(root, "dist/src"))).sort(), publicAssets
    .filter(path => path.startsWith("src/")).map(path => path.slice(4)).sort());
  const published = await readFile(join(root, "dist/src/config.js"), "utf8");
  assert.equal(published.includes(secret), false);
  assert.match(published, /"localEditor":false/);
  const html = await readFile(join(root, "dist/index.html"), "utf8");
  assert.match(html, /connect-src 'self' https:\/\/openlibrary\.org https:\/\/example\.supabase\.co;/);
  assert.equal(html.includes("*.supabase.co"), false);
});

test("build rejects leaked credentials before publishing any files", async t => {
  const root = await fixture(t);
  await writeFile(join(root, "src/app.js"), secret);
  await assert.rejects(buildSite({ root, config }), /Refusing to publish src\/app.js/);
  await assert.rejects(stat(join(root, "dist")), { code: "ENOENT" });
});

test("build rejects symlinks to local credentials", async t => {
  const root = await fixture(t);
  await writeFile(join(root, ".env"), secret);
  await rm(join(root, "src/app.js"));
  await symlink(join(root, ".env"), join(root, "src/app.js"));
  await assert.rejects(buildSite({ root, config }), /linked asset/);
});

test("page policy restricts the database origin and disallows unused browser actions", () => {
  const policy = contentSecurityPolicy(config);
  for (const directive of ["default-src 'none'", "base-uri 'none'", "form-action 'none'", "frame-src 'none'", "worker-src 'none'"])
    assert.ok(policy.split("; ").includes(directive));
  assert.ok(policy.includes(`connect-src 'self' https://openlibrary.org ${config.supabaseUrl}`));
  assert.equal(policy.includes("*"), false);
  assert.equal(policy.includes(config.supabaseSecretKey), false);
  assert.equal(contentSecurityPolicy().includes("supabase"), false);
  const input = '<meta http-equiv="Content-Security-Policy" content="default-src *" />';
  assert.ok(renderPage(input, config).includes(policy));
  assert.throws(() => renderPage("<html>No policy</html>", config), /must declare/);
  assert.throws(() => contentSecurityPolicy({ ...config, supabaseUrl: "https://bad.example';script-src-elem'unsafe-inline'" }), /HTTPS project URL/);
});

test("database requests never forward an API key through an HTTP redirect", async t => {
  let forwarded = 0;
  const target = createServer((req, res) => {
    forwarded++;
    res.end("[]");
  });
  const source = createServer((req, res) => {
    assert.equal(req.headers.apikey, config.supabaseSecretKey);
    res.writeHead(302, { Location: `http://127.0.0.1:${target.address().port}/collect` });
    res.end();
  });
  for (const server of [target, source]) {
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    t.after(() => new Promise(resolve => {
      server.closeAllConnections();
      server.close(resolve);
    }));
  }
  await assert.rejects(requestDatabase("books", {
    config: { ...config, supabaseUrl: `http://127.0.0.1:${source.address().port}` },
    key: config.supabaseSecretKey,
  }), /Could not reach Supabase/);
  assert.equal(forwarded, 0);
});
