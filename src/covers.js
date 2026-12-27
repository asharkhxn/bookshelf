import { validISBN } from "./books.js";
import { requestOpenLibrary } from "./open-library.js";

const metadata = new Map();
const failures = new Map();

export function isbnEditions(value) {
  const isbn = String(value || "").replace(/[\s-]/g, "").toUpperCase();
  if (!validISBN(isbn)) return [];
  if (isbn.length === 10) {
    const base = `978${isbn.slice(0, 9)}`;
    const check = (10 - [...base].reduce((sum, n, i) => sum + Number(n) * (i % 2 ? 3 : 1), 0) % 10) % 10;
    return [isbn, `${base}${check}`];
  }
  if (!isbn.startsWith("978")) return [isbn];
  const base = isbn.slice(3, 12);
  const check = (11 - [...base].reduce((sum, n, i) => sum + Number(n) * (10 - i), 0) % 11) % 11;
  return [isbn, `${base}${check === 10 ? "X" : check}`];
}

function sourceURL(source, size) {
  return `https://covers.openlibrary.org/b/${source.type}/${source.value}-${size}.jpg?default=false`;
}

function initialSources(book) {
  const sources = [];
  if (Number.isSafeInteger(book.coverId) && book.coverId > 0)
    sources.push({ type: "id", value: book.coverId });
  sources.push(...isbnEditions(book.isbn).map(value => ({ type: "isbn", value })));
  return sources;
}

export function coverCandidates(book, size = "L") {
  const safeSize = ["S", "M", "L"].includes(size) ? size : "L";
  return initialSources(book).map(source => sourceURL(source, safeSize));
}

export async function recoverCoverSources(book, options = {}) {
  const isbn = isbnEditions(book.isbn)[0] || "";
  const work = /^\/works\/OL\d+W$/.test(book.sourceKey || "") ? book.sourceKey : "";
  if (!isbn && !work) return [];
  const key = `${isbn}|${work}`;
  const cached = metadata.get(key);
  if (cached && cached.expires > Date.now()) return cached.promise;
  const promise = (async () => {
    const sources = [];
    const requestOptions = { ...options, priority: 1 };
    if (isbn) {
      try {
        const data = await requestOpenLibrary("/api/books", {
          ...requestOptions, params: { bibkeys: `ISBN:${isbn}`, format: "json", jscmd: "data" },
        });
        const entry = data?.[`ISBN:${isbn}`];
        for (const url of Object.values(entry?.cover || {})) {
          if (typeof url !== "string") continue;
          const match = url.match(/^https?:\/\/covers\.openlibrary\.org\/b\/id\/([1-9]\d*)-[SML]\.jpg(?:\?.*)?$/);
          if (match && Number.isSafeInteger(Number(match[1]))) sources.push({ type: "id", value: Number(match[1]) });
        }
        const edition = entry?.identifiers?.openlibrary?.find(value => /^OL\d+M$/.test(value));
        if (edition) sources.push({ type: "olid", value: edition });
      } catch { /* Try the exact work, then keep the designed cover. */ }
    }
    if (work) {
      try {
        const data = await requestOpenLibrary(`${work}.json`, requestOptions);
        if (Array.isArray(data?.covers)) for (const value of data.covers) {
          if (Number.isSafeInteger(value) && value > 0) sources.push({ type: "id", value });
          if (sources.length >= 6) break;
        }
      } catch { /* A missing catalogue image must not break the shelf. */ }
    }
    return [...new Map(sources.map(source => [`${source.type}/${source.value}`, source])).values()].slice(0, 6);
  })();
  if (metadata.size >= 100) metadata.delete(metadata.keys().next().value);
  metadata.set(key, { promise, expires: Date.now() + 600000 });
  void promise.then(sources => {
    const entry = metadata.get(key);
    if (!sources.length && entry?.promise === promise) entry.expires = Date.now() + 30000;
  });
  return promise;
}

// Native lazy image loading delays fallbacks until that book is near the viewport.
// Only exact ISBN/work identifiers are used: never guess a cover from a similar title.
export function attachCover(image, book, { size = "M", onUnavailable, onResolved, visibilityTarget, ...options } = {}) {
  const safeSize = ["S", "M", "L"].includes(size) ? size : "M";
  const sources = initialSources(book), tried = new Set();
  let recovered = false, current, observer, finished = false;
  image.referrerPolicy = "no-referrer";
  const cleanup = () => {
    finished = true;
    observer?.disconnect();
    image.removeEventListener("error", failed);
    image.removeEventListener("load", loaded);
  };
  async function next() {
    if (finished) return;
    while (sources.length) {
      current = sources.shift();
      const url = sourceURL(current, safeSize);
      if (tried.has(url) || (failures.get(url) || 0) > Date.now()) continue;
      tried.add(url); image.src = url; return;
    }
    if (!recovered) {
      recovered = true;
      sources.push(...await recoverCoverSources(book, options));
      if (!image.isConnected) { cleanup(); return; }
      image.loading = "eager";
      return next();
    }
    cleanup(); image.remove(); onUnavailable?.();
  }
  function failed() {
    if (image.src) {
      if (failures.size >= 300) failures.delete(failures.keys().next().value);
      failures.set(image.src, Date.now() + 60000);
    }
    if (!image.isConnected) { cleanup(); return; }
    void next();
  }
  function loaded() {
    if (image.naturalWidth <= 1 || image.naturalHeight <= 1) { failed(); return; }
    cleanup();
    onResolved?.(current?.type === "id" ? current.value : null);
  }
  image.addEventListener("error", failed);
  image.addEventListener("load", loaded);
  const recoverable = isbnEditions(book.isbn).length || /^\/works\/OL\d+W$/.test(book.sourceKey || "");
  if (!sources.length && !recoverable) {
    queueMicrotask(() => { if (!finished) { cleanup(); image.remove(); onUnavailable?.(); } });
  } else if (!sources.length && image.loading === "lazy" && typeof IntersectionObserver !== "undefined") {
    observer = new IntersectionObserver(entries => {
      if (!image.isConnected) { cleanup(); return; }
      if (entries.some(entry => entry.isIntersecting)) { observer.disconnect(); void next(); }
    }, { rootMargin: "200px" });
    queueMicrotask(() => {
      if (finished) return;
      if (!image.isConnected) { cleanup(); return; }
      observer.observe(visibilityTarget || image.parentElement || image);
    });
  } else void next();
  return cleanup;
}
