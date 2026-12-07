const LEVELS = {
  DEBUG: "debug",
  INFO: "info",
  WARN: "warn",
  WARNING: "warn",
  ERROR: "error",
};

function levelKey(level) {
  return LEVELS[String(level || "").toUpperCase()] || "";
}

export function fieldText(value) {
  if (value == null) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return JSON.stringify(value);
}

function parseSlogText(line) {
  const fields = {};
  const re = /([A-Za-z0-9_.-]+)=("(?:\\.|[^"\\])*"|[^\s]+)/g;
  let match;
  let any = false;
  while ((match = re.exec(line))) {
    any = true;
    let value = match[2];
    if (value.startsWith('"')) {
      try {
        value = JSON.parse(value);
      } catch {
        value = value.slice(1, -1);
      }
    }
    fields[match[1]] = value;
  }
  return any ? fields : null;
}

// What the window asks of every line each time it draws is worked out once:
// its level, when it was written, and its text to search.
function prepared(line) {
  return {
    ...line,
    key: levelKey(line.level),
    at: Date.parse(line.time),
    text: `${line.msg}\n${line.raw}`.toLowerCase(),
  };
}

function parseLogLine(line) {
  const raw = String(line || "").trim();
  if (!raw) return null;
  if (raw.startsWith("{")) {
    try {
      const obj = JSON.parse(raw);
      if (obj && typeof obj === "object" && !Array.isArray(obj)) {
        const { time, level, msg, message, ...fields } = obj;
        return prepared({
          time: time == null ? "" : String(time),
          level: String(level || "").toUpperCase(),
          msg: String(msg || message || ""),
          fields,
          raw,
        });
      }
    } catch {
      // A text line can start with a brace. Fall through.
    }
  }
  const parsed = parseSlogText(raw);
  if (!parsed) return prepared({ time: "", level: "", msg: raw, fields: {}, raw });
  const { time = "", level = "", msg = "", ...fields } = parsed;
  return prepared({ time: String(time), level: String(level).toUpperCase(), msg: String(msg), fields, raw });
}

function parseLogChunk(text) {
  return String(text || "")
    .split("\n")
    .map(parseLogLine)
    .filter(Boolean);
}

// takeLogChunk keeps an unfinished last line until a later poll completes it.
export function takeLogChunk(pending, text, eof) {
  const combined = `${pending || ""}${text || ""}`;
  if (!combined) return { pending: "", lines: [] };
  if (!eof && !combined.endsWith("\n")) {
    const cut = combined.lastIndexOf("\n");
    if (cut < 0) return { pending: combined, lines: [] };
    return {
      pending: combined.slice(cut + 1),
      lines: parseLogChunk(combined.slice(0, cut)),
    };
  }
  return { pending: "", lines: parseLogChunk(combined) };
}

export function formatLogTime(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso || "";
  const pad = (n, width = 2) => String(n).padStart(width, "0");
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// A time for the volume chart. The span decides how much is worth showing:
// seconds for a few minutes of logs, the date once they cover more than a day.
export function formatChartTime(ms, span = 0) {
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n) => String(n).padStart(2, "0");
  const clock = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  if (span >= 24 * 60 * 60 * 1000) return `${MONTHS[date.getMonth()]} ${date.getDate()} ${clock}`;
  if (span >= 10 * 60 * 1000) return clock;
  return `${clock}:${pad(date.getSeconds())}`;
}

/**
 * filterLines goes over the lines once. `shown` pass everything. `searched`
 * pass the levels and the search but not the field filters, for the panel
 * that offers those. `levelCounts` leave out only the levels, so that a level
 * that is off still says how many lines it would add.
 */
export function filterLines(lines, { levels, query, filters }) {
  const needle = query.toLowerCase();
  const levelCounts = { debug: 0, info: 0, warn: 0, error: 0 };
  const searched = [];
  const shown = [];
  for (const line of lines) {
    if (needle && !line.text.includes(needle)) continue;
    const picked = filters.every((filter) => fieldText(line.fields[filter.key]) === filter.value);
    if (picked && line.key) levelCounts[line.key] += 1;
    if (line.key && !levels[line.key]) continue;
    searched.push(line);
    if (picked) shown.push(line);
  }
  return { searched, shown, levelCounts };
}

export function fieldStats(lines) {
  if (!lines.length) return [];
  const counts = new Map();
  const values = new Map();
  for (const line of lines) {
    for (const [key, value] of Object.entries(line.fields || {})) {
      counts.set(key, (counts.get(key) || 0) + 1);
      const text = fieldText(value);
      if (!values.has(key)) values.set(key, new Map());
      const bucket = values.get(key);
      bucket.set(text, (bucket.get(text) || 0) + 1);
    }
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 14)
    .map(([key, count]) => ({
      key,
      percent: Math.round((count / lines.length) * 100),
      values: [...values.get(key).entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, 6)
        .map(([value, n]) => ({ value, count: n })),
    }));
}

// Each bucket carries the time it covers and `first`, the position in
// `lines` of its earliest line (-1 when it has none), so a bar can be
// labelled and can lead back to its lines.
export function volumeBuckets(lines, buckets = 32) {
  let min = Infinity;
  let max = -Infinity;
  for (const { at } of lines) {
    if (at < min) min = at;
    if (at > max) max = at;
  }
  if (max < min) return [];
  // Keep at least a minute on screen so two close lines share a bar
  // instead of being stretched across the whole chart.
  const span = Math.max(max - min, 60 * 1000);
  const start = max - span;
  const width = span / buckets;
  const out = Array.from({ length: buckets }, (_, index) => ({
    debug: 0,
    info: 0,
    warn: 0,
    error: 0,
    total: 0,
    start: start + index * width,
    end: start + (index + 1) * width,
    first: -1,
  }));
  lines.forEach((line, position) => {
    if (Number.isNaN(line.at)) return;
    const bucket = out[Math.min(buckets - 1, Math.max(0, Math.floor((line.at - start) / width)))];
    bucket[line.key || "info"] += 1;
    bucket.total += 1;
    if (bucket.first < 0) bucket.first = position;
  });
  return out;
}

export const LOG_LEVELS = [
  { key: "debug", label: "Debug" },
  { key: "info", label: "Info" },
  { key: "warn", label: "Warn" },
  { key: "error", label: "Error" },
];

export const LEVEL_COLOR = {
  debug: "#8aa4c8",
  info: "#47fff0",
  warn: "#f5c451",
  error: "#f07178",
};
