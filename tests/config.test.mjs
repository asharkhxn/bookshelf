import test from "node:test";
import assert from "node:assert/strict";
import { readConfiguration, configurationModule } from "../server/config.mjs";

const env = {
  SUPABASE_URL: "https://example.supabase.co",
  SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
  SUPABASE_SECRET_KEY: "sb_secret_server_only_test",
};

test("public configuration excludes server credentials and disables published editing", () => {
  const config = readConfiguration(env);
  const published = configurationModule(config);
  assert.equal(published.includes(env.SUPABASE_SECRET_KEY), false);
  assert.match(published, /"localEditor":false/);
  assert.match(configurationModule(config, true), /"localEditor":true/);
  assert.match(configurationModule({ ...config, supabaseSecretKey: "" }, true), /"localEditor":false/);
});

test("validates project URLs, public key types and partial configuration", () => {
  assert.throws(() => readConfiguration({ ...env, SUPABASE_URL: "http://example.com" }), /HTTPS/);
  assert.throws(() => readConfiguration({ ...env, SUPABASE_PUBLISHABLE_KEY: "sb_secret_test" }), /publishable/);
  const key = role => `eyJheader.${Buffer.from(JSON.stringify({ role })).toString("base64url")}.signature`;
  assert.throws(() => readConfiguration({ ...env, SUPABASE_PUBLISHABLE_KEY: key("service_role") }), /publishable/);
  assert.equal(readConfiguration({ ...env, SUPABASE_PUBLISHABLE_KEY: key("anon") }).supabasePublishableKey, key("anon"));
  assert.throws(() => readConfiguration({ SUPABASE_URL: env.SUPABASE_URL }), /both/);
  assert.throws(() => readConfiguration({ ...env, PORT: "65536" }), /PORT/);
  assert.throws(() => readConfiguration({ ...env, PORT: "-1" }), /PORT/);
  assert.throws(() => readConfiguration({ ...env, SUPABASE_URL: "https://example.com';" }), /HTTPS/);
  assert.equal(readConfiguration({ ...env, SUPABASE_URL: "https://EXAMPLE.supabase.co/" }).supabaseUrl, env.SUPABASE_URL);
  assert.throws(() => configurationModule({ ...readConfiguration(env), supabasePublishableKey: env.SUPABASE_SECRET_KEY }), /publishable/);
});
