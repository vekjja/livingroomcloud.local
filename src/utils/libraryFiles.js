// Walk a media library, including folders, and keep files with the given extensions.
// Hidden names are already omitted by the server.

export async function listLibraryFiles(send, root, extensions) {
  const response = await send({
    cmd: "list_files",
    fs: "sd",
    path: root,
    recursive: true,
    extensions,
  });
  const files = (response?.files || []).filter((file) => !file.isDirectory);
  files.sort((a, b) =>
    String(a.path || a.name).localeCompare(String(b.path || b.name), undefined, {
      sensitivity: "base",
    })
  );
  return files;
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
