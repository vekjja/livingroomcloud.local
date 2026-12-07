/** Banner and system label: "Living Room Cloud" reads as "Living Room". */
export function bannerTitle(name) {
  const cleaned = String(name || "Living Room")
    .replace(/\bcloud\b/gi, "")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || "Living Room";
}

const UNITS = ["B", "KB", "MB", "GB", "TB"];

/** "1.5 MB" for a number of bytes. */
export function bytesToHumanReadable(bytes) {
  let size = Number(bytes) || 0;
  let unit = 0;
  while (size >= 1024 && unit < UNITS.length - 1) {
    size /= 1024;
    unit += 1;
  }
  return `${unit ? size.toFixed(1) : Math.round(size)} ${UNITS[unit]}`;
}

/** "3 d 4 h" for how long something has been running, or "" when that is not known. */
export function formatUptime(seconds) {
  const n = Math.floor(Number(seconds) || 0);
  if (n <= 0) return "";
  const days = Math.floor(n / 86400);
  const hours = Math.floor((n % 86400) / 3600);
  const minutes = Math.floor((n % 3600) / 60);
  if (days) return `${days} d ${hours} h`;
  if (hours) return `${hours} h ${minutes} min`;
  return `${Math.max(1, minutes)} min`;
}

/**
 * Sorts names the way people do: "Episode 2" before "Episode 10", and capitals
 * like small letters. One comparer is kept, as making it is the slow part.
 */
export const compareNames = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" }).compare;

// "The Office" is under O. A title that is only an article keeps it.
const withoutArticle = (title) => title.replace(/^\s*(?:the|an|a)\s+(?=\S)/i, "");

/**
 * Sorts titles as a library does, by the first word that is not "the", "a" or
 * "an". Two that are the same apart from that, such as "The Office" and
 * "Office", are still told apart, so that their episodes do not mix.
 */
export const compareTitles = (a, b) => compareNames(withoutArticle(a), withoutArticle(b)) || compareNames(a, b);

/** "1 file" or "3 files". */
export const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;
