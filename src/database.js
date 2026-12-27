import { configuration } from "./config.js";

export class DatabaseError extends Error {
  constructor(message, status = 503) {
    super(message);
    this.name = "DatabaseError";
    this.status = status;
  }
}

export function requireDatabase(config) {
  if (!config.supabaseUrl || !config.supabasePublishableKey)
    throw new DatabaseError(
      "Supabase is not configured. Set SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY.",
    );
}

export async function requestDatabase(
  path,
  {
    config = configuration,
    key = config.supabasePublishableKey,
    fetcher = fetch,
    method = "GET",
    params = {},
    body,
    signal,
    count = false,
  } = {},
) {
  requireDatabase(config);
  const url = new URL(`/rest/v1/${path}`, config.supabaseUrl);
  url.search = new URLSearchParams(params);
  const headers = { apikey: key, Accept: "application/json" };
  if (key.startsWith("eyJ")) headers.Authorization = `Bearer ${key}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (count) headers.Prefer = "count=exact";
  let response;
  try {
    response = await fetcher(url, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(15000)])
        : AbortSignal.timeout(15000),
      cache: "no-store",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      redirect: "error",
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new DatabaseError("Could not reach Supabase. Please try again.");
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    if (["PGRST202", "42P01", "42883"].includes(data?.code))
      throw new DatabaseError(
        "Database setup is incomplete. Apply the Supabase migrations.",
      );
    if (response.status === 429)
      throw new DatabaseError("Too many recommendations. Try again in a minute.", 429);
    if (["23505", "PT409"].includes(data?.code))
      throw new DatabaseError("This record already exists. Reload and try again.", 409);
    if (["22023", "22P02", "23514", "23502", "PT400"].includes(data?.code))
      throw new DatabaseError("Check the book details and try again.", 400);
    if (response.status === 404)
      throw new DatabaseError("This record no longer exists. Reload the library.", 404);
    if ([401, 403].includes(response.status))
      throw new DatabaseError("Database access was denied. Check the Supabase configuration.");
    throw new DatabaseError("The database request failed. Please try again.");
  }
  if (data === null)
    throw new DatabaseError("Supabase returned an invalid response.");
  const total = response.headers?.get("content-range")?.split("/").at(-1);
  return {
    data,
    count: total && /^\d+$/.test(total) ? Number(total) : null,
  };
}
