export function searchWords(value) {
  return String(value).normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
    .match(/[\p{L}\p{N}]+/gu) || [];
}

export function editDistance(left, right) {
  const a = Array.from(left), b = Array.from(right);
  const rows = Array.from({ length: a.length + 1 }, (_, index) => [index]);
  for (let j = 0; j <= b.length; j++) rows[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    rows[i][j] = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1,
      rows[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
      rows[i][j] = Math.min(rows[i][j], rows[i - 2][j - 2] + 1);
  }
  return rows[a.length][b.length];
}

const stopWords = new Set(["a", "an", "and", "the", "of", "for", "to", "in", "on", "with"]);
export const meaningfulWords = value => searchWords(value).filter(word => !stopWords.has(word));

// Literal alternatives work with the catalogue's query parser without relying on
// its inconsistent fuzzy/wildcard support. Keep queries and edit distance bounded.
export function spellingQuery(value) {
  let budget = 1600, expanded = 0;
  return meaningfulWords(value).slice(0, 8).map(word => {
    if (!/^[a-z]{4,16}$/.test(word) || expanded >= 3) return word;
    expanded++;
    const variants = new Set([word]);
    for (let i = 0; i < word.length - 1; i++)
      variants.add(word.slice(0, i) + word[i + 1] + word[i] + word.slice(i + 2));
    for (let i = 0; i < word.length; i++) variants.add(word.slice(0, i) + word.slice(i + 1));
    for (const letter of "aeiou") for (let i = 0; i <= word.length; i++)
      variants.add(word.slice(0, i) + letter + word.slice(i));
    for (const letter of "aeiourstn") for (let i = 0; i < word.length; i++)
      variants.add(word.slice(0, i) + letter + word.slice(i + 1));
    const selected = [];
    for (const candidate of variants) {
      const cost = candidate.length + 4;
      if (budget < cost || selected.length === 48) break;
      selected.push(candidate); budget -= cost;
    }
    const clause = selected.length > 1 ? `(${selected.join(" OR ")})` : word;
    return `(title:${clause} OR author:${clause})`;
  }).join(" AND ");
}

export function matchScore(book, query) {
  const words = searchWords(`${book.title} ${book.author}`);
  const queryWords = meaningfulWords(query);
  if (!queryWords.length) return 0;
  let sum = 0;
  for (const term of queryWords) {
    const distance = Math.min(...words.map(word =>
      word.startsWith(term) ? 0 : editDistance(term, word)));
    if (distance > (term.length >= 8 ? 2 : term.length >= 4 ? 1 : 0)) return 0;
    sum += 1 - distance / term.length;
  }
  return sum / queryWords.length;
}
