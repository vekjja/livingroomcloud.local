// releaseName turns a scene-style file or torrent name such as
// "South.Park.S01E05.An.Elephant.Makes.Love.to.a.Pig.720p.WEB-DL.x265-PSA.mkv"
// into something people read: a title, a detail line, and quality tags.

const EXTENSION = /\.(mkv|mp4|m4v|avi|mov|wmv|webm|ts|mpg|mpeg|torrent)$/i;

const TAGS = [
  [/^(2160p|4k|uhd)$/i, "4K"],
  [/^1080[pi]$/i, "1080p"],
  [/^720p$/i, "720p"],
  [/^(480p|576p|sd)$/i, "SD"],
  [/^(x265|h\.?265|hevc)$/i, "HEVC"],
  [/^(x264|h\.?264|avc)$/i, "H.264"],
  [/^av1$/i, "AV1"],
  [/^(hdr|hdr10|hdr10\+|dv|dovi)$/i, "HDR"],
  [/^(web-?dl|webrip|web)$/i, "WEB"],
  [/^(bluray|blu-ray|bdrip|brrip|remux)$/i, "Blu-ray"],
  [/^hdtv$/i, "HDTV"],
  [/^(dvdrip|dvd)$/i, "DVD"],
  [/^flac$/i, "FLAC"],
  [/^mp3$/i, "MP3"],
];

// Words that only describe the release. The title ends at the first one.
const NOISE = /^(complete|proper|repack|extended|unrated|remastered|internal|limited|multi|dual|subbed|dubbed|10bit|8bit|2ch|5\.1|6ch|aac(2\.0)?|ac3|dts|ddp?5\.1|atmos|nf|amzn|dsnp|hmax|hulu|atvp)$/i;

function tagFor(word) {
  for (const [pattern, label] of TAGS) {
    if (pattern.test(word)) return label;
  }
  return "";
}

function words(raw) {
  return raw
    .replace(EXTENSION, "")
    // A leading [Group] names the uploader; later [1080p] style groups are tags.
    .replace(/^\s*\[[^\]]*\]\s*/, "")
    .replace(/[[\]]/g, " ")
    .replace(/\bh\.(26[45])\b/gi, "h$1")
    .replace(/\b(\d)\.(\d)\b/g, "$1_$2")
    .replace(/[._]+/g, " ")
    .replace(/\s+-\s*[A-Za-z0-9]+$/, " ")
    .replace(/-([A-Za-z0-9]+)$/, (match, group) => (tagFor(group) ? ` ${group}` : " "))
    .split(/\s+/)
    .filter(Boolean);
}

function tidy(list) {
  return list.join(" ").replace(/\s*[-–(]+\s*$/, "").replace(/^[\s-–]+/, "").trim();
}

// The same names are read again on every poll of a list, so each is worked
// out once.
const known = new Map();
const MAX_KNOWN = 1000;

export function releaseName(raw) {
  const key = String(raw || "");
  let parsed = known.get(key);
  if (!parsed) {
    if (known.size >= MAX_KNOWN) known.clear();
    parsed = parse(key);
    known.set(key, parsed);
  }
  return parsed;
}

function parse(raw) {
  const base = raw.split("/").pop() || "";
  const parts = words(base);
  const tags = [];
  const title = [];
  const after = [];
  let season = 0;
  let episode = 0;
  let year = 0;
  let stage = "title";

  for (let i = 0; i < parts.length; i += 1) {
    const word = parts[i];
    const clean = word.replace(/[()]/g, "");
    const tag = tagFor(clean);
    if (tag) {
      if (!tags.includes(tag)) tags.push(tag);
      stage = "done";
      continue;
    }
    if (stage === "done") continue;
    const code = /^s(\d{1,2})e(\d{1,3})(?:-?e?\d{1,3})?$/i.exec(clean);
    if (code && !season) {
      season = Number(code[1]);
      episode = Number(code[2]);
      stage = "after";
      continue;
    }
    const seasonOnly = /^s(\d{1,2})$/i.exec(clean);
    if (seasonOnly && stage === "title") {
      season = Number(seasonOnly[1]);
      stage = "after";
      continue;
    }
    if (/^season$/i.test(clean) && /^\d{1,2}$/.test(parts[i + 1] || "") && stage === "title") {
      season = Number(parts[i + 1]);
      i += 1;
      stage = "after";
      continue;
    }
    if (/^(19|20)\d{2}$/.test(clean) && title.length && stage === "title") {
      year = Number(clean);
      stage = "after";
      continue;
    }
    if (NOISE.test(clean)) {
      // "The Complete Soundtrack" is part of a name. The word only ends the
      // title when what follows is more release detail, or nothing.
      const next = (parts[i + 1] || "").replace(/[()]/g, "");
      const plainNext = next && !tagFor(next) && !NOISE.test(next) && !/^s\d{1,2}(e\d{1,3})?$/i.test(next) && !/^(19|20)\d{2}$/.test(next);
      if (stage === "title" && title.length && plainNext) {
        title.push(word);
        continue;
      }
      stage = "done";
      continue;
    }
    if (stage === "title") title.push(word);
    else if (stage === "after") after.push(word);
  }

  const name = tidy(title) || tidy(parts) || base;
  const extra = tidy(after);
  const detail = [];
  if (season && episode) detail.push(`S${season} · E${episode}`);
  else if (season) detail.push(`Season ${season}`);
  if (year) detail.push(String(year));
  if (extra && !(season && !episode)) detail.push(extra);
  return { title: name, detail: detail.join(" · "), tags, season, episode, year };
}
