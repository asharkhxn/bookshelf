const pending = [];
let running = false, lastStarted = 0;

async function drain() {
  running = true;
  try {
    while (pending.length) {
      pending.sort((a, b) => a.priority - b.priority);
      const delay = Math.max(0, pending[0].interval - (Date.now() - lastStarted));
      if (delay) await new Promise(resolve => setTimeout(resolve, delay));
      pending.sort((a, b) => a.priority - b.priority);
      const job = pending.shift();
      if (!job) continue;
      job.signal?.removeEventListener("abort", job.abort);
      if (job.signal?.aborted) { job.reject(job.signal.reason); continue; }
      lastStarted = Date.now();
      try {
        const fetcher = job.fetcher;
        const response = await fetcher(job.url, {
          credentials: "omit", referrerPolicy: "no-referrer", redirect: "error",
          signal: job.signal
            ? AbortSignal.any([job.signal, AbortSignal.timeout(12000)])
            : AbortSignal.timeout(12000),
        });
        if (!response.ok) {
          const error = Error(response.status === 429
            ? "Book search is busy. Wait a moment and try again."
            : "Book information is unavailable. Try again or enter the book manually.");
          error.status = response.status;
          throw error;
        }
        const result = await response.json();
        job.signal?.throwIfAborted();
        job.resolve(result);
      } catch (error) { job.reject(error); }
    }
  } finally { running = false; }
}

// Cover recovery shares the provider's rate limit, behind interactive searches.
export function requestOpenLibrary(path, {
  params = {}, signal, fetcher = fetch, requestIntervalMs = 1100, priority = 0,
} = {}) {
  signal?.throwIfAborted();
  if (!/^\/(?:search\.json|api\/books|works\/OL\d+W\.json)$/.test(path))
    throw Error("Invalid Open Library resource.");
  const url = new URL(path, "https://openlibrary.org");
  url.search = new URLSearchParams(params);
  return new Promise((resolve, reject) => {
    const job = { url, signal, fetcher, priority, interval: requestIntervalMs, resolve, reject };
    job.abort = () => {
      const index = pending.indexOf(job);
      if (index !== -1) pending.splice(index, 1);
      reject(signal.reason);
    };
    signal?.addEventListener("abort", job.abort, { once: true });
    pending.push(job);
    if (!running) void drain();
  });
}
