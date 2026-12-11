// Files on the server. A path is the real path on the Pi, such as
// /home/livingroomcloud/Videos/Film.mp4. "/Music" and "/Videos" are also
// understood as short names for the two libraries.

import { apiJson, getApiUrl, mediaUrl } from "./api";
import { getAuthHeader } from "./auth";
import { compareNames } from "./format";
import { filesPass } from "./terminal";

// What the server's short error codes mean to a person.
function fileErrorText(code) {
  switch (code) {
    case "protected":
      return "That folder is protected";
    case "file_open_failed":
      return "Could not open the file";
    case "write_failed":
      return "Could not write the file";
    case "invalid_name":
      return "That name cannot be used";
    case "invalid_path":
      return "That folder is not available";
    case "is_directory":
      return "That is a folder";
    case "no_space":
      return "There is not enough space";
    case "exists":
      return "Something with that name is already there";
    case "into_itself":
      return "A folder cannot go inside itself";
    case "other_disk":
      return "That folder is on another disk, and things cannot be moved between disks yet";
    default:
      return code || "Something went wrong";
  }
}

async function call(path, options) {
  try {
    return await apiJson(path, options);
  } catch (err) {
    const failure = new Error(fileErrorText(err?.message));
    failure.status = err?.status;
    throw failure;
  }
}

// Names that start with "." are left out of everything here, unless `hidden`
// is asked for. The server only goes along with that for an admin, and never
// for the places passwords and keys are kept. Away from home it also takes
// the terminal's password, which filesPass stands for.
const withHidden = (hidden) => (hidden ? 1 : "");
const passHeader = (hidden) => (hidden && filesPass() ? { "X-Terminal-Pass": filesPass() } : {});

// An answer from /api/files and the like, with or without hidden names.
const ask = (path, hidden, { query, ...options } = {}) =>
  call(path, { ...options, query: { ...query, hidden: withHidden(hidden) }, headers: passHeader(hidden) });

const post = (path, json, hidden) => ask(path, hidden, { json, timeoutMs: 0 });

// One folder. "/" lists the disks. Answers { path, files, hiddenBar }, where
// path is the real folder, and hiddenBar why hidden names were asked for and
// are not in it: "password" when it takes the terminal's, "home" when that
// has none, so they are only shown at home, and "" when they are.
export async function listFiles(path, hidden = false) {
  const body = await ask("/api/files", hidden, { query: { path } });
  return { path: body?.path || path, files: Array.isArray(body?.files) ? body.files : [], hiddenBar: body?.hiddenBar || "" };
}

// Every file below root with one of the extensions, sorted by path.
// Hidden names are left out by the server.
export async function listLibraryFiles(root, extensions) {
  const query = { path: root, recursive: 1, ext: extensions?.join(",") };
  const body = await call("/api/files", { query, timeoutMs: 30000 });
  const files = (Array.isArray(body?.files) ? body.files : []).filter((file) => !file.isDirectory);
  files.sort((a, b) => compareNames(a.path || a.name, b.path || b.name));
  return { root: body?.path || root, files };
}

// Show Album/song.mp3 when the file is not directly in the library root.
export function libraryLabel(file, root) {
  const name = file?.name || "";
  const path = String(file?.path || "");
  const base = String(root || "").replace(/\/+$/, "");
  const prefix = `${base}/`.toLowerCase();
  if (path && base && path.toLowerCase().startsWith(prefix)) {
    const rel = path.slice(base.length + 1);
    if (rel) return rel;
  }
  return name;
}

// Space on the disk that holds path: { total, used, free } in bytes.
export async function fetchStorage(path, hidden = false) {
  const body = await ask("/api/storage", hidden, { query: { path: path || "/" } });
  return { total: body?.total || 0, used: body?.used || 0, free: body?.free || 0 };
}

export const makeFolder = (path, name, hidden) => post("/api/files/mkdir", { path, name }, hidden);
export const renameFile = (path, name, hidden) => post("/api/files/rename", { path, name }, hidden);
export const deleteFile = (path, hidden) => post("/api/files/delete", { path }, hidden);
/** moveFile puts the file or folder at `path` into the folder `to`, on the same disk. */
export const moveFile = (path, to, hidden) => post("/api/files/move", { path, to }, hidden);

// The address of a file, for a player, a link, or a new tab. With download
// the browser saves it instead of showing it.
export function fileUrl(path, { download = false, hidden = false } = {}) {
  return mediaUrl("/api/stream", { path, download: download ? 1 : "", hidden: withHidden(hidden), pass: hidden ? filesPass() : "" });
}

// Length and encoding of one song: { size, durationMs, bitrate, sampleRate }.
export function fetchAudioInfo(path, signal) {
  return apiJson("/api/audio/info", { query: { path }, signal });
}

// Send one file into the folder dir. The browser streams it from disk, so a
// film does not have to fit in memory. Answers { done, cancel }: done
// settles when the server has the whole file.
export function uploadFile(dir, file, onProgress, hidden = false) {
  const xhr = new XMLHttpRequest();
  const query = new URLSearchParams({ path: dir, name: file.name, ...(hidden ? { hidden: 1 } : null) });
  const done = new Promise((resolve, reject) => {
    xhr.open("PUT", `${getApiUrl()}/api/files/upload?${query}`);
    const auth = getAuthHeader();
    if (auth) xhr.setRequestHeader("Authorization", auth);
    Object.entries(passHeader(hidden)).forEach(([name, value]) => xhr.setRequestHeader(name, value));
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    xhr.upload.onprogress = (event) => {
      if (!onProgress || !event.lengthComputable || !event.total) return;
      onProgress(Math.min(100, Math.round((event.loaded / event.total) * 100)));
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        if (onProgress) onProgress(100);
        resolve();
        return;
      }
      let code = "";
      try {
        code = JSON.parse(xhr.responseText || "{}").error || "";
      } catch {
        // ignore
      }
      reject(new Error(xhr.status === 401 ? "Sign in again" : fileErrorText(code)));
    };
    xhr.onerror = () => reject(new Error("The connection was lost"));
    xhr.onabort = () => reject(new Error("Upload cancelled"));
    xhr.send(file);
  });
  return { done, cancel: () => xhr.abort() };
}
