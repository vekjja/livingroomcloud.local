// Files on the server. A path is the real path on the Pi, such as
// /home/livingroomcloud/Videos/Film.mp4. "/Music" and "/Videos" are also
// understood as short names for the two libraries.

import { apiJson, getApiUrl, withToken } from "./api";
import { getAuthHeader } from "./auth";

// What the server's short error codes mean to a person.
export function fileErrorText(code) {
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

const post = (path, body) => call(path, { method: "POST", body: JSON.stringify(body) });

// One folder. "/" lists the disks. Answers { path, files }, where path is
// the real folder.
export async function listFiles(path) {
  const body = await call(`/api/files?path=${encodeURIComponent(path)}`);
  return { path: body?.path || path, files: Array.isArray(body?.files) ? body.files : [] };
}

// Every file below root with one of the extensions, sorted by path.
// Hidden names are left out by the server.
export async function listLibraryFiles(root, extensions) {
  const query = new URLSearchParams({ path: root, recursive: "1" });
  if (extensions?.length) query.set("ext", extensions.join(","));
  const body = await call(`/api/files?${query}`, { timeoutMs: 30000 });
  const files = (Array.isArray(body?.files) ? body.files : []).filter((file) => !file.isDirectory);
  files.sort((a, b) =>
    String(a.path || a.name).localeCompare(String(b.path || b.name), undefined, {
      sensitivity: "base",
    })
  );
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
export async function fetchStorage(path) {
  const body = await call(`/api/storage?path=${encodeURIComponent(path || "/")}`);
  return { total: body?.total || 0, used: body?.used || 0, free: body?.free || 0 };
}

export const makeFolder = (path, name) => post("/api/files/mkdir", { path, name });
export const renameFile = (path, name) => post("/api/files/rename", { path, name });
export const deleteFile = (path) => post("/api/files/delete", { path });

// The address of a file, for a player, a link, or a new tab. With download
// the browser saves it instead of showing it.
export function fileUrl(path, { download = false } = {}) {
  const query = new URLSearchParams({ path });
  if (download) query.set("download", "1");
  return withToken(`${getApiUrl()}/api/stream?${query}`);
}

// Length and encoding of one song: { size, durationMs, bitrate, sampleRate }.
export function fetchAudioInfo(path, signal) {
  return apiJson(`/api/audio/info?path=${encodeURIComponent(path)}`, { signal });
}

// Send one file into the folder dir. The browser streams it from disk, so a
// film does not have to fit in memory. Answers { done, cancel }: done
// settles when the server has the whole file.
export function uploadFile(dir, file, onProgress) {
  const xhr = new XMLHttpRequest();
  const query = new URLSearchParams({ path: dir, name: file.name });
  const done = new Promise((resolve, reject) => {
    xhr.open("PUT", `${getApiUrl()}/api/files/upload?${query}`);
    const auth = getAuthHeader();
    if (auth) xhr.setRequestHeader("Authorization", auth);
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
