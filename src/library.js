import { genres, validISBN, validateBook } from "./books.js";
import { configuration } from "./config.js";
import { DatabaseError, requestDatabase, requireDatabase } from "./database.js";

const pageSize = 24;
const bookFields = "id,title,author,genre,isbn,cover_id,open_library_key,reading_status,rating,review,created_at,updated_at";

export function bookPayload(book) {
  return {
    title: book.title,
    author: book.author,
    genre: book.genre,
    isbn: book.isbn || null,
    cover_id: book.coverId || null,
    open_library_key: book.sourceKey || null,
  };
}

function fromDatabase(row, shelf, recommendation) {
  return validateBook({
    id: recommendation?.id || row.id,
    title: row.title,
    author: row.author,
    genre: row.genre,
    isbn: row.isbn || "",
    coverId: row.cover_id,
    sourceKey: row.open_library_key || "",
    readingStatus: row.reading_status,
    rating: row.rating || 0,
    notes: row.review || "",
    recommendedBy: recommendation?.recommender_name || "",
    note: recommendation?.message || "",
  }, shelf);
}

export async function loadPage(
  shelf,
  { config = configuration, fetcher = fetch, query = "", genre = "All", cursor = null, signal } = {},
) {
  requireDatabase(config);
  if (!["read", "recommended"].includes(shelf) || !genres.includes(genre))
    throw new DatabaseError("Invalid shelf or genre.", 400);
  const term = query.trim().slice(0, 200);
  const tokens = validISBN(term)
    ? [term.replace(/[\s-]/g, "").toUpperCase()]
    : term.match(/[\p{L}\p{N}]+/gu) || [];
  if (term && !tokens.length)
    return { books: [], count: 0, cursor: null };
  const recommended = shelf === "recommended";
  const params = {
    select: recommended
      ? `id,recommender_name,message,created_at,book:books!inner(${bookFields})`
      : bookFields,
    order: "created_at.desc,id.desc",
    limit: String(pageSize),
  };
  if (!recommended) params.reading_status = "not.is.null";
  if (genre !== "All") params[recommended ? "book.genre" : "genre"] = `eq.${genre}`;
  if (tokens.length)
    params[recommended ? "book.search_document" : "search_document"] =
      `fts(simple).${tokens.map(token => `${token}:*`).join(" & ")}`;
  if (cursor) {
    if (
      !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(cursor.id) ||
      !/^\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:\d{2})$/.test(cursor.createdAt) ||
      !Number.isFinite(Date.parse(cursor.createdAt)) ||
      (cursor.searchMode !== undefined && cursor.searchMode !== "fuzzy")
    ) throw new DatabaseError("Invalid page cursor.", 400);
    params.or = `(created_at.lt.${cursor.createdAt},and(created_at.eq.${cursor.createdAt},id.lt.${cursor.id}))`;
  }
  let approximate = cursor?.searchMode === "fuzzy";
  const read = () => requestDatabase(approximate
    ? `rpc/${recommended ? "search_book_recommendations" : "search_library_books"}`
    : recommended ? "recommendations" : "books", {
    config, fetcher, params: approximate
      ? Object.fromEntries(Object.entries({ ...params, p_query: term })
        .filter(([key]) => !key.endsWith("search_document")))
      : params,
    signal, count: true,
  });
  let { data, count } = await read();
  if (Array.isArray(data) && !data.length && !cursor && !validISBN(term) && /\p{L}/u.test(term) && term.length >= 4) {
    approximate = true;
    ({ data, count } = await read());
  }
  if (!Array.isArray(data)) throw new DatabaseError("Supabase returned an invalid book list.");
  let books;
  try {
    books = data.map(row => fromDatabase(recommended ? row.book : row, shelf, recommended ? row : null));
  } catch {
    throw new DatabaseError("The saved book data is invalid. Check the database records.");
  }
  const last = data.at(-1);
  return {
    books,
    count: count ?? data.length,
    approximate,
    cursor: data.length === pageSize && (count === null || count > data.length)
      ? { id: last.id, createdAt: last.created_at, ...(approximate ? { searchMode: "fuzzy" } : {}) }
      : null,
  };
}

export async function loadLibrary(options = {}) {
  const [read, recommended] = await Promise.all([
    loadPage("read", options), loadPage("recommended", options),
  ]);
  return {
    read: read.books,
    recommended: recommended.books,
    counts: { read: read.count, recommended: recommended.count },
    cursors: { read: read.cursor, recommended: recommended.cursor },
    approximate: { read: Boolean(read.approximate), recommended: Boolean(recommended.approximate) },
    editable: Boolean((options.config || configuration).localEditor),
  };
}

export async function saveBook(
  operation, shelf, value, { config = configuration, fetcher = fetch } = {},
) {
  requireDatabase(config);
  if (!["upsert", "delete"].includes(operation))
    throw new DatabaseError("Invalid save operation.", 400);
  const book = validateBook(value, shelf);
  if (config.localEditor) {
    let response;
    try {
      response = await fetcher(new URL("../api/library", import.meta.url), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "omit",
        referrerPolicy: "no-referrer",
        redirect: "error",
        body: JSON.stringify({ operation, shelf, book }),
        signal: AbortSignal.timeout(15000),
      });
    } catch {
      throw new DatabaseError("Could not reach the local editor. Please try again.");
    }
    const result = await response.json().catch(() => null);
    if (!response.ok)
      throw new DatabaseError(result?.error || "The book could not be saved.", response.status);
    if (!result || typeof result.id !== "string")
      throw new DatabaseError("The local editor returned an invalid response.");
    return result;
  }
  if (shelf !== "recommended" || operation !== "upsert")
    throw new DatabaseError("Library editing is available only on your local development server.", 403);
  const { data } = await requestDatabase("rpc/submit_recommendation", {
    config, fetcher, method: "POST",
    body: {
      p_book: bookPayload(book),
      p_recommender_name: book.recommendedBy,
      p_message: book.note || null,
      p_submission_id: book.id,
    },
  });
  if (!data || typeof data.id !== "string")
    throw new DatabaseError("Supabase returned an invalid save response.");
  return data;
}
