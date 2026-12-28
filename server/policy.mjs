import { publicConfiguration } from "./config.mjs";

export function contentSecurityPolicy(config = {}) {
  const { supabaseUrl } = publicConfiguration(config);
  return [
    "default-src 'none'",
    "script-src 'self'",
    "script-src-attr 'none'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "style-src-elem 'self' https://fonts.googleapis.com",
    "font-src https://fonts.gstatic.com",
    // Open Library redirects older covers through Internet Archive image servers.
    "img-src 'self' https://covers.openlibrary.org https://archive.org https://*.us.archive.org data:",
    `connect-src 'self' https://openlibrary.org${supabaseUrl ? ` ${supabaseUrl}` : ""}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-src 'none'",
    "worker-src 'none'",
  ].join("; ");
}

export function renderPage(input, config) {
  const html = String(input);
  const meta = /(<meta\s+http-equiv="Content-Security-Policy"\s+content=")[^"]*("\s*\/?>)/i;
  if (!meta.test(html)) throw Error("The page must declare its Content Security Policy before publication.");
  return html.replace(meta, (_, before, after) => `${before}${contentSecurityPolicy(config)}${after}`);
}
