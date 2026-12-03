const LEVELS = {
  DEBUG: "debug",
  INFO: "info",
  WARN: "warn",
  WARNING: "warn",
  ERROR: "error",
};

export function levelKey(level) {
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

export function parseLogLine(line) {
  const raw = String(line || "").trim();
  if (!raw) return null;
  if (raw.startsWith("{")) {
    try {
      const obj = JSON.parse(raw);
      if (obj && typeof obj === "object" && !Array.isArray(obj)) {
        const { time, level, msg, message, ...fields } = obj;
        return {
          time: time == null ? "" : String(time),
          level: String(level || "").toUpperCase(),
          msg: String(msg || message || ""),
          fields,
          raw,
        };
      }
    } catch {
      // A text line can start with a brace. Fall through.
    }
  }
  const parsed = parseSlogText(raw);
  if (!parsed) {
    return { time: "", level: "", msg: raw, fields: {}, raw };
  }
  const time = parsed.time == null ? "" : String(parsed.time);
  const level = String(parsed.level || "").toUpperCase();
  const msg = parsed.msg == null ? "" : String(parsed.msg);
  delete parsed.time;
  delete parsed.level;
  delete parsed.msg;
  return { time, level, msg, fields: parsed, raw };
}

export function parseLogChunk(text) {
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

export function lineMatches(line, { levels, query, filters }) {
  const key = levelKey(line.level);
  if (key && levels && levels[key] === false) return false;
  if (query) {
    const needle = query.toLowerCase();
    const hay = `${line.msg}\n${line.raw}`.toLowerCase();
    if (!hay.includes(needle)) return false;
  }
  for (const filter of filters || []) {
    if (fieldText(line.fields?.[filter.key]) !== filter.value) return false;
  }
  return true;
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

const VOLUME_KEYS = ["error", "warn", "info", "debug"];

// Each bucket carries the time it covers and `first`, the position in
// `lines` of its earliest line (-1 when it has none), so a bar can be
// labelled and can lead back to its lines.
export function volumeBuckets(lines, buckets = 32) {
  const timed = [];
  lines.forEach((line, index) => {
    const t = Date.parse(line.time);
    if (!Number.isNaN(t)) timed.push({ t, index, level: levelKey(line.level) || "info" });
  });
  if (!timed.length) return [];
  let max = timed[0].t;
  for (const row of timed) {
    if (row.t > max) max = row.t;
  }
  // Keep at least a minute on screen so two close lines share a bar
  // instead of being stretched across the whole chart.
  const span = Math.max(max - timed.reduce((min, row) => Math.min(min, row.t), max), 60 * 1000);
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
  for (const row of timed) {
    let index = Math.floor(((row.t - start) / span) * buckets);
    if (index < 0) index = 0;
    if (index >= buckets) index = buckets - 1;
    const key = VOLUME_KEYS.includes(row.level) ? row.level : "info";
    out[index][key] += 1;
    out[index].total += 1;
    if (out[index].first < 0 || row.index < out[index].first) out[index].first = row.index;
  }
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
