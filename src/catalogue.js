import { validISBN, guessGenre } from "./books.js";
const cache = new Map();
let requestQueue = Promise.resolve();
let lastRequestStarted = 0;

function pause(milliseconds, signal) {
  signal?.throwIfAborted();
  if (milliseconds <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const finish = () => {
      signal?.removeEventListener("abort", abort);
      resolve();
    };
    const timer = setTimeout(finish, milliseconds);
    const abort = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      reject(signal.reason);
    };
    signal?.addEventListener("abort", abort, { once: true });
  });
}

// Process only the latest uncancelled input, at the public API's request rate.
function requestCatalogue(query, { signal, fetcher, requestIntervalMs }) {
  const request = requestQueue.then(async () => {
    signal?.throwIfAborted();
    await pause(
      Math.max(0, requestIntervalMs - (Date.now() - lastRequestStarted)),
      signal,
    );
    signal?.throwIfAborted();
    const url = new URL("https://openlibrary.org/search.json");
    url.search = new URLSearchParams({
      q: query,
      lang: "en",
      limit: "8",
      fields:
        "key,title,author_name,cover_i,isbn,subject,editions,editions.title,editions.language,editions.isbn,editions.cover_i",
    });
    lastRequestStarted = Date.now();
    const response = await fetcher(url, {
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(12000)])
        : AbortSignal.timeout(12000),
    });
    if (!response.ok)
      throw Error(
        response.status === 429
          ? "Book search is busy. Wait a moment and try again."
          : "Book search is unavailable. Try again or enter the book manually.",
      );
    const result = await response.json();
    signal?.throwIfAborted();
    if (!Array.isArray(result.docs))
      throw Error(
        "Book search returned an invalid response. Try manual entry.",
      );
    return result.docs;
  });
  requestQueue = request.then(
    () => {},
    () => {},
  );
  return request;
}

function strings(value) {
  return Array.isArray(value)
    ? value.filter((item) => typeof item === "string" && item.trim())
    : [];
}
function normalizeResult(book, searchedISBN) {
  const editions = Array.isArray(book.editions?.docs)
    ? book.editions.docs.filter(
        (edition) => edition && typeof edition === "object",
      )
    : [];
  const edition =
    editions.find(
      (item) => searchedISBN && strings(item.isbn).includes(searchedISBN),
    ) ||
    editions.find((item) => strings(item.language).includes("eng")) ||
    editions[0];
  // Preserve useful distinctions if an edition omits "graphic novel" or "study guide".
  const hasFormat =
    /graphic novel|study guide|summary|sparknotes|classicnotes/i.test(
      book.title,
    );
  const title =
    !hasFormat && typeof edition?.title === "string" && edition.title.trim()
      ? edition.title
      : book.title;
  const coverId =
    [edition?.cover_i, book.cover_i].find(
      (value) => Number.isSafeInteger(value) && value > 0,
    ) || null;
  return {
    title: title.slice(0, 200),
    author: (strings(book.author_name).join(", ") || "Unknown author").slice(
      0,
      160,
    ),
    isbn:
      searchedISBN ||
      [...strings(edition?.isbn), ...strings(book.isbn)].find(validISBN) ||
      "",
    coverId,
    sourceKey: /^\/works\/OL\d+W$/.test(book.key) ? book.key : "",
    genre: guessGenre(strings(book.subject)),
  };
}

export async function searchCatalogue(
  query,
  { signal, fetcher = fetch, requestIntervalMs = 1100 } = {},
) {
  signal?.throwIfAborted();
  const term = query.trim();
  if (term.length < 2) throw Error("Enter at least two characters.");
  const cacheKey = term.toLowerCase().replace(/\s+/g, " ");
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.time < 600000) return cached.books;
  const isbn = validISBN(term) ? term.replace(/[\s-]/g, "").toUpperCase() : "";
  const tokens = term.match(/[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/gu) || [];
  if (!isbn && !tokens.length) return [];
  // Match incomplete final words, so "alchem" can already find "The Alchemist".
  const keywords = tokens
    .map((token, index) =>
      index === tokens.length - 1 && token.length >= 2 ? `${token}*` : token,
    )
    .join(" ");
  const options = { signal, fetcher, requestIntervalMs };
  let docs = await requestCatalogue(isbn ? `isbn:${isbn}` : keywords, options);
  let relatedMatch = false;
  const broader = tokens.slice(0, -1);
  if (
    !docs.length &&
    !isbn &&
    broader.some(
      (token) =>
        token.length > 2 &&
        !["the", "and", "for", "with"].includes(token.toLowerCase()),
    )
  ) {
    // A mistyped final keyword should not hide otherwise relevant title/author matches.
    signal?.throwIfAborted();
    docs = await requestCatalogue(broader.join(" "), options);
    relatedMatch = docs.length > 0;
  }
  const books = docs
    .filter(
      (book) => book && typeof book.title === "string" && book.title.trim(),
    )
    .map((book) => ({ ...normalizeResult(book, isbn), relatedMatch }));
  if (cache.size >= 40) cache.delete(cache.keys().next().value);
  cache.set(cacheKey, { time: Date.now(), books });
  return books;
}
