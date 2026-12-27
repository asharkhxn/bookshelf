// Report credential types only; never include matching values in an error or log.
const patterns = [
  ["Supabase secret key", /sb_secret_[A-Za-z0-9_-]{20,}/],
  ["Supabase access token", /sbp_[a-f0-9]{30,}/],
  ["GitHub token", /(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})/],
  ["AWS access key", /(?:AKIA|ASIA)[A-Z0-9]{16}/],
  ["private key", /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/],
  ["database password in URL", /(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|rediss?):\/\/[^\s:@/]+:[^\s@/]+@/i],
  ["service token", /(?:sk_live_[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]{20,}|AIza[0-9A-Za-z_-]{30,})/],
];

export function findCredentialTypes(input, knownSecrets = []) {
  const text = String(input);
  const found = patterns.filter(([, pattern]) => pattern.test(text)).map(([type]) => type);
  if (knownSecrets.some(value => value && text.includes(value)))
    found.push("configured server credential");
  for (const token of text.matchAll(/eyJ[A-Za-z0-9_-]+\.([A-Za-z0-9_-]+)\.[A-Za-z0-9_-]+/g)) {
    try {
      if (JSON.parse(Buffer.from(token[1], "base64url").toString()).role === "service_role")
        found.push("service-role JWT");
    } catch { /* Not a JWT payload. */ }
  }
  return [...new Set(found)];
}

export function assertNoCredentials(input, path, knownSecrets = []) {
  const types = findCredentialTypes(input, knownSecrets);
  if (types.length)
    throw Error(`Refusing to publish ${path}: detected ${types.join(", ")}. Credential values are hidden.`);
}
