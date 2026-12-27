import { existsSync } from "node:fs";
import { loadEnvFile } from "node:process";
import { fileURLToPath } from "node:url";

export function loadProjectEnvironment() {
  const file = fileURLToPath(new URL("../.env", import.meta.url));
  if (existsSync(file)) loadEnvFile(file);
}

export function readConfiguration(env = process.env) {
  let supabaseUrl = (env.SUPABASE_URL || "").trim().replace(/\/$/, "");
  const supabasePublishableKey = (env.SUPABASE_PUBLISHABLE_KEY || "").trim();
  const supabaseSecretKey = (
    env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY || ""
  ).trim();
  if (supabaseUrl) {
    let url;
    try { url = new URL(supabaseUrl); }
    catch { throw Error("SUPABASE_URL must be a valid HTTPS project URL."); }
    if (
      url.protocol !== "https:" || url.username || url.password ||
      url.pathname !== "/" || url.search || url.hash ||
      !/^[a-z0-9]+(?:[.-][a-z0-9]+)*$/i.test(url.hostname)
    ) throw Error("SUPABASE_URL must be an HTTPS project URL without credentials or a path.");
    supabaseUrl = url.origin;
  }
  if (supabasePublishableKey) {
    let publicKey = supabasePublishableKey.startsWith("sb_publishable_");
    if (supabasePublishableKey.startsWith("eyJ")) {
      try {
        publicKey = JSON.parse(
          Buffer.from(supabasePublishableKey.split(".")[1], "base64url").toString(),
        ).role === "anon";
      } catch { publicKey = false; }
    }
    if (!publicKey)
      throw Error("SUPABASE_PUBLISHABLE_KEY must be a publishable or legacy anon key.");
  }
  if (Boolean(supabaseUrl) !== Boolean(supabasePublishableKey))
    throw Error("Set both SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY.");
  if (supabaseSecretKey && !supabaseUrl)
    throw Error("Local editing requires the Supabase URL and publishable key too.");
  if (supabaseSecretKey) {
    let serverKey = supabaseSecretKey.startsWith("sb_secret_");
    if (supabaseSecretKey.startsWith("eyJ")) {
      try {
        serverKey = JSON.parse(
          Buffer.from(supabaseSecretKey.split(".")[1], "base64url").toString(),
        ).role === "service_role";
      } catch { serverKey = false; }
    }
    if (!serverKey) throw Error("SUPABASE_SECRET_KEY must be a secret or legacy service-role key.");
  }
  if (env.PORT && (!/^\d+$/.test(env.PORT) || Number(env.PORT) > 65535))
    throw Error("PORT must be a number between 0 and 65535.");
  return { supabaseUrl, supabasePublishableKey, supabaseSecretKey };
}

export function publicConfiguration(config, localEditor = false) {
  const validated = readConfiguration({
    SUPABASE_URL: config.supabaseUrl,
    SUPABASE_PUBLISHABLE_KEY: config.supabasePublishableKey,
  });
  return {
    supabaseUrl: validated.supabaseUrl,
    supabasePublishableKey: validated.supabasePublishableKey,
    localEditor: Boolean(localEditor && config.supabaseSecretKey),
  };
}

export function configurationModule(config, localEditor = false) {
  return `export const configuration = Object.freeze(${JSON.stringify(publicConfiguration(config, localEditor))});\n`;
}
