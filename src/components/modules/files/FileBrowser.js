import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Box,
  Button,
  ButtonBase,
  IconButton,
  LinearProgress,
  ListItemIcon,
  Menu,
  MenuItem,
  Skeleton,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import { alpha } from "@mui/material/styles";
import ArrowDownwardRoundedIcon from "@mui/icons-material/ArrowDownwardRounded";
import ArrowUpwardRoundedIcon from "@mui/icons-material/ArrowUpwardRounded";
import ChevronRightRoundedIcon from "@mui/icons-material/ChevronRightRounded";
import CreateNewFolderOutlinedIcon from "@mui/icons-material/CreateNewFolderOutlined";
import DeleteIcon from "@mui/icons-material/Delete";
import DownloadRoundedIcon from "@mui/icons-material/DownloadRounded";
import DriveFileMoveRoundedIcon from "@mui/icons-material/DriveFileMoveRounded";
import EditIcon from "@mui/icons-material/Edit";
import FolderOpenRoundedIcon from "@mui/icons-material/FolderOpenRounded";
import FolderRoundedIcon from "@mui/icons-material/FolderRounded";
import HomeRoundedIcon from "@mui/icons-material/HomeRounded";
import MoreVertIcon from "@mui/icons-material/MoreVert";
import OpenInNewRoundedIcon from "@mui/icons-material/OpenInNewRounded";
import RefreshRoundedIcon from "@mui/icons-material/RefreshRounded";
import StorageRoundedIcon from "@mui/icons-material/StorageRounded";
import UploadRoundedIcon from "@mui/icons-material/UploadRounded";
import VisibilityOffRoundedIcon from "@mui/icons-material/VisibilityOffRounded";
import VisibilityRoundedIcon from "@mui/icons-material/VisibilityRounded";
import { PasswordField } from "../../deviceSettings/settingsUi";
import { EmptyState, SearchField, labelSx, pillSx, primaryPillSx, scrollbarSx } from "../../common/controls";
import Prompt from "../../common/Prompt";
import { MUTED } from "../../../theme/colors";
import { useIsAdmin } from "../../../utils/access";
import { deleteFile, fetchStorage, fileUrl, listFiles, makeFolder, moveFile, renameFile, uploadFile } from "../../../utils/files";
import { bytesToHumanReadable, compareNames, plural } from "../../../utils/format";
import { notify } from "../../../utils/notify";
import { safeGetItem, safeSetItem } from "../../../utils/storage";
import { unlockFiles } from "../../../utils/terminal";
import { fileKind } from "./fileKinds";
// The two files name each other. Each only uses the other while it draws.
import FolderPicker from "./FolderPicker";

// "/" is the list of disks.
const ROOT = "/";

// Whether files whose names start with a dot are shown, in this browser.
const HIDDEN_KEY = "livingroom.files.showHidden";

// Today shows the time. Any other day shows the date.
function formatModified(ms) {
  if (!ms) return "—";
  const date = new Date(ms);
  const now = new Date();
  if (date.toDateString() === now.toDateString()) {
    return date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  }
  const year = date.getFullYear() === now.getFullYear() ? undefined : "numeric";
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric", year });
}

// The browser loads a file straight from the server: a new tab shows it, and
// a download goes to disk as it arrives. Nothing is held in memory, so a film
// is no different from a text file.
function follow(file, download, hidden) {
  const link = document.createElement("a");
  link.href = fileUrl(file.path, { download, hidden });
  if (download) link.download = file.name;
  else {
    link.target = "_blank";
    link.rel = "noopener";
  }
  document.body.appendChild(link);
  link.click();
  link.remove();
}

const WIDE = "@container files (max-width: 640px)";
const NARROW = "@container files (max-width: 420px)";

// A folder that something dragged over it would be moved into.
const dropHereSx = {
  outline: "2px solid",
  outlineColor: (theme) => theme.palette.primary.main,
  outlineOffset: -2,
  backgroundColor: (theme) => alpha(theme.palette.primary.main, 0.14),
};

// The look of the rows, for the list that holds them. A folder can have
// thousands, so the styles are made once here and not by each of them.
const gridSx = {
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr) 96px 132px 36px",
  alignItems: "center",
  columnGap: "12px",
  [WIDE]: { gridTemplateColumns: "minmax(0, 1fr) 84px 36px", "& .col-modified": { display: "none" } },
  [NARROW]: { gridTemplateColumns: "minmax(0, 1fr) 36px", "& .col-size": { display: "none" } },
};
const rowsSx = {
  "& .file-row": {
    ...gridSx,
    minHeight: 44,
    padding: "0 8px",
    borderRadius: "4.5px",
    cursor: "pointer",
    transition: "background-color 120ms ease",
    contentVisibility: "auto",
    containIntrinsicSize: "auto 44px",
    "&:hover": { backgroundColor: "rgba(255,255,255,0.06)" },
    "&:focus-visible": { outline: "2px solid", outlineColor: (theme) => theme.palette.primary.main, outlineOffset: -2 },
    "&.inert": { cursor: "default", opacity: 0.45, backgroundColor: "transparent" },
    // A hidden file stands back a little, as it does on a computer.
    "&.dotted .file-name": { opacity: 0.6 },
    // The row that is being dragged, and the folder it would go into.
    "&.dragging": { opacity: 0.4 },
    "&.drop-here": dropHereSx,
  },
  "& .file-name": { display: "flex", alignItems: "center", gap: "10px", minWidth: 0, fontSize: "0.875rem", lineHeight: 1.35 },
  "& .file-name div": { minWidth: 0 },
  "& .file-name div > *": { display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  "& .file-icon": {
    flex: "0 0 auto",
    width: 30,
    height: 30,
    borderRadius: "4px",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    color: (theme) => theme.palette.primary.main,
    backgroundColor: "color-mix(in srgb, currentColor 14%, transparent)",
  },
  "& .col-size, & .col-modified": { fontSize: "0.8125rem", color: MUTED, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" },
  "& .col-size": { textAlign: "right" },
  // On a narrow window the size is under the name.
  "& .file-name .file-sub": { display: "none", fontSize: "0.75rem", color: MUTED, [NARROW]: { display: "block" } },
};

// `movable` lets the row be dragged into a folder. A folder says, in
// data-drop, where something dropped on it goes.
const FileRow = memo(function FileRow({ file, disk, picking, movable, onOpen, onMenu }) {
  const folder = file.isDirectory;
  // In the folder chooser a file is only there to show what the folder holds.
  const inert = picking && !folder;
  const kind = folder ? null : fileKind(file.name);
  const Icon = kind ? kind.Icon : !disk ? FolderRoundedIcon : file.home ? HomeRoundedIcon : StorageRoundedIcon;
  const size = folder ? "—" : bytesToHumanReadable(file.size);
  return (
    <div
      className={`file-row${inert ? " inert" : ""}${file.hidden ? " dotted" : ""}`}
      draggable={movable || undefined}
      data-path={file.path}
      data-drop={folder && !disk ? file.path : undefined}
      onClick={inert ? undefined : () => onOpen(file)}
      onContextMenu={(event) => onMenu(event, file)}
      {...(inert
        ? null
        : {
            role: "button",
            tabIndex: 0,
            "aria-label": `${folder ? "Open folder" : "Open"} ${file.name}`,
            onKeyDown: (event) => {
              if (event.target !== event.currentTarget || (event.key !== "Enter" && event.key !== " ")) return;
              event.preventDefault();
              onOpen(file);
            },
          })}
    >
      <div className="file-name">
        <span className="file-icon" style={kind ? { color: kind.color } : undefined}>
          <Icon sx={{ fontSize: 18 }} />
        </span>
        <div>
          <span style={{ fontWeight: folder ? 600 : 500 }}>{file.name}</span>
          <span className="file-sub">{folder ? (disk ? "Disk" : "Folder") : size}</span>
        </div>
      </div>
      <span className="col-size">{disk ? "" : size}</span>
      <span className="col-modified">{disk ? "" : formatModified(file.modified)}</span>
      {inert ? (
        <span />
      ) : disk || picking ? (
        <ChevronRightRoundedIcon sx={{ fontSize: 20, color: MUTED, justifySelf: "end" }} />
      ) : (
        <IconButton
          size="small"
          aria-label={`Actions for ${file.name}`}
          onClick={(event) => {
            event.stopPropagation();
            onMenu(event, file);
          }}
          sx={{ justifySelf: "end", color: MUTED }}
        >
          <MoreVertIcon fontSize="small" />
        </IconButton>
      )}
    </div>
  );
});

// The path as steps: the disks, the disk, then each folder under it.
function crumbsOf(path, disk) {
  const crumbs = [{ label: "Disks", path: ROOT }];
  if (!disk) return crumbs;
  let walked = disk.path;
  crumbs.push({ label: disk.name || disk.path, path: walked });
  path
    .slice(disk.path.length)
    .split("/")
    .filter(Boolean)
    .forEach((part) => {
      walked += (walked.endsWith("/") ? "" : "/") + part;
      crumbs.push({ label: part, path: walked });
    });
  return crumbs;
}

const hasFiles = (event) => Array.from(event.dataTransfer?.types || []).includes("Files");

const parentOf = (path) => path.slice(0, path.lastIndexOf("/")) || ROOT;
const baseName = (path) => path.slice(path.lastIndexOf("/") + 1);

/**
 * The file browser. Given onPickFolder it becomes a folder chooser: folders
 * open, files are shown but do nothing, and a button hands back the folder
 * that is open. startPath is the folder the chooser opens at, and pickVerb
 * what its button says before the folder's name.
 */
export default function FileBrowser({ deviceOnline, onPickFolder, onCancelPick, startPath = "", pickVerb = "Use" }) {
  const picking = Boolean(onPickFolder);
  // A viewer may open and download files, and change nothing.
  const canChange = useIsAdmin();
  // Hidden files are an admin's to see, and the chooser has no use for them.
  const [wantsHidden, setWantsHidden] = useState(() => safeGetItem(HIDDEN_KEY) === "1");
  const showHidden = wantsHidden && canChange && !picking;
  // Away from home they take the terminal's password, which is being asked
  // for. It is only asked for when the button was pressed, and not by a
  // browser that had them on the last time.
  const [unlocking, setUnlocking] = useState(false);
  const pressedRef = useRef(false);

  const [disks, setDisks] = useState([]);
  // The folder that is open, and what is in it.
  const [{ path, files }, setFolder] = useState({ path: ROOT, files: [] });
  const [storage, setStorage] = useState({ total: 0, used: 0, free: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("");
  const [sort, setSort] = useState({ key: "name", dir: 1 });
  // The file being uploaded: { label, percent }, or null.
  const [upload, setUpload] = useState(null);
  const [dragOver, setDragOver] = useState(false);
  // The menu of a file: { file, top, left }, or null.
  const [menu, setMenu] = useState(null);
  // What is being asked: { kind: "folder" | "rename" | "delete", file, name }, or null.
  const [ask, setAsk] = useState(null);
  // The file a folder is being chosen for, to move it there.
  const [moving, setMoving] = useState(null);

  const dragDepthRef = useRef(0);
  const uploadRef = useRef(null);
  const asked = useRef(0);
  const pathRef = useRef("");
  // The row that is being dragged, and the folder it is over.
  const draggedRef = useRef(null);
  const overRef = useRef(null);

  // Leaving the browser stops an upload.
  useEffect(() => () => uploadRef.current?.cancel(), []);

  // open shows a folder, and answers whether it could. A later one that was
  // asked for meanwhile is the one to show.
  const open = useCallback(
    async (next) => {
      asked.current += 1;
      const turn = asked.current;
      setLoading(true);
      setError("");
      try {
        const listed = await listFiles(next, showHidden);
        if (turn !== asked.current) return true;
        const pressed = showHidden && pressedRef.current;
        if (showHidden) pressedRef.current = false;
        if (listed.hiddenBar) {
          setWantsHidden(false);
          if (pressed && listed.hiddenBar === "password") setUnlocking(true);
          if (pressed && listed.hiddenBar === "home") notify("Hidden files stay at home until the terminal has a password. Set one there, under Settings › Security.");
        }
        if (next === ROOT) setDisks(listed.files.filter((file) => file.isDirectory));
        pathRef.current = next;
        setFolder({ path: next, files: listed.files });
        fetchStorage(next, showHidden).then(
          (space) => turn === asked.current && setStorage(space),
          () => {}
        );
        return true;
      } catch (err) {
        if (turn === asked.current) {
          setError(err.status === 0 ? "Cannot reach the server. Check your connection." : `Could not open the folder: ${err.message}`);
        }
        return false;
      } finally {
        if (turn === asked.current) setLoading(false);
      }
    },
    [showHidden]
  );

  // It opens at the folder it was left in when the device comes back, or the
  // one it was given. Either may be gone. Otherwise it starts at the disks,
  // which is where a USB drive that was just plugged in is found.
  useEffect(() => {
    if (!deviceOnline) return;
    listFiles(ROOT).then(
      async ({ files: listed }) => {
        setDisks(listed.filter((file) => file.isDirectory));
        for (const place of [pathRef.current, startPath]) {
          // eslint-disable-next-line no-await-in-loop
          if (place && place !== ROOT && (await open(place))) return;
        }
        open(ROOT);
      },
      () => open(ROOT)
    );
  }, [deviceOnline, startPath, open]);

  const toggleHidden = () => {
    safeSetItem(HIDDEN_KEY, wantsHidden ? "0" : "1");
    pressedRef.current = !wantsHidden;
    setWantsHidden(!wantsHidden);
  };

  const atRoot = path === ROOT;
  const busy = loading || Boolean(upload);
  const disk = disks.find((item) => path === item.path || path.startsWith(`${item.path}/`));
  const crumbs = crumbsOf(path, disk);
  const folderName = crumbs[crumbs.length - 1].label;

  const openFile = useCallback(
    (file) => {
      if (file.isDirectory) open(file.path);
      else follow(file, false, showHidden);
    },
    [open, showHidden]
  );

  const openMenu = useCallback(
    (event, file) => {
      event.preventDefault();
      if (!picking) setMenu({ file, top: event.clientY - 4, left: event.clientX - 2 });
    },
    [picking]
  );

  // fromMenu closes the menu and does something with its file.
  const fromMenu = (work) => () => {
    setMenu(null);
    work(menu.file);
  };

  // What went well is a notification. What went wrong stays on screen.
  const finish = async () => {
    const { kind, file } = ask;
    const name = ask.name.trim();
    setAsk(null);
    setError("");
    try {
      if (kind === "folder") await makeFolder(path, name, showHidden);
      if (kind === "rename") await renameFile(file.path, name, showHidden);
      if (kind === "delete") await deleteFile(file.path, showHidden);
      const done = { folder: `Created folder ${name}`, rename: `Renamed to ${name}`, delete: `Deleted ${file?.name}` };
      notify(done[kind], { severity: "success" });
      open(path);
    } catch (err) {
      const what = { folder: "create the folder", rename: "rename it", delete: "delete it" };
      setError(`Could not ${what[kind]}: ${err.message}`);
    }
  };

  // moveInto puts a file or folder into another folder of the same disk.
  const moveInto = async (file, folder) => {
    if (!file || folder === parentOf(file.path)) return;
    setError("");
    try {
      await moveFile(file.path, folder, showHidden);
      notify(`Moved ${file.name} to ${baseName(folder)}`, { severity: "success" });
    } catch (err) {
      setError(`Could not move ${file.name}: ${err.message}`);
    }
    open(pathRef.current);
  };

  // A row is dragged onto a folder in the list, or onto one of the folders
  // above this one in the path, and lands in it. These are on the whole
  // browser, so that they hear about both. Where the row may be dropped is
  // marked on the element itself: the list does not have to be drawn again
  // for every folder the pointer crosses.
  const canMove = canChange && !picking && path !== ROOT;
  const mark = (target) => {
    if (overRef.current === target) return;
    overRef.current?.classList.remove("drop-here");
    target?.classList.add("drop-here");
    overRef.current = target;
  };
  // The folder under the pointer that the dragged row could go into: not
  // itself, and not the folder it is already in.
  const landing = (event) => {
    const dragged = draggedRef.current;
    const target = dragged ? event.target.closest?.("[data-drop]") : null;
    if (!target) return null;
    const folder = target.dataset.drop;
    return folder === dragged.path || folder === parentOf(dragged.path) ? null : target;
  };
  const moveHandlers = canMove
    ? {
        onDragStart: (event) => {
          const row = event.target.closest?.(".file-row[data-path]");
          const file = row && files.find((item) => item.path === row.dataset.path);
          if (!file) return;
          draggedRef.current = file;
          event.dataTransfer.effectAllowed = "move";
          event.dataTransfer.setData("text/plain", file.name);
          row.classList.add("dragging");
        },
        onDragOver: (event) => {
          const target = landing(event);
          mark(target);
          if (!target) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = "move";
        },
        onDrop: (event) => {
          const target = landing(event);
          if (!target) return;
          event.preventDefault();
          moveInto(draggedRef.current, target.dataset.drop);
        },
        onDragEnd: (event) => {
          event.target.classList?.remove("dragging");
          mark(null);
          draggedRef.current = null;
        },
      }
    : null;

  // Files go up one at a time, in the order they were picked or dropped.
  const uploadFiles = async (list) => {
    if (!list.length || atRoot) return;
    const total = list.reduce((sum, file) => sum + (file.size || 0), 0);
    if (storage.total > 0 && total > storage.free) {
      setError(`Not enough space: ${bytesToHumanReadable(total)} to upload, ${bytesToHumanReadable(storage.free)} free.`);
      return;
    }
    setError("");
    let done = 0;
    try {
      for (const file of list) {
        const label = list.length > 1 ? `${file.name} (${done + 1} of ${list.length})` : file.name;
        setUpload({ label, percent: 0 });
        uploadRef.current = uploadFile(path, file, (percent) => setUpload({ label, percent }), showHidden);
        // eslint-disable-next-line no-await-in-loop
        await uploadRef.current.done;
        done += 1;
      }
      notify(done === 1 ? `Uploaded ${list[0].name}` : `Uploaded ${done} files`, { severity: "success" });
    } catch (err) {
      setError(`Upload failed${done ? ` after ${done} of ${list.length} files` : ""}: ${err.message}`);
    }
    uploadRef.current = null;
    setUpload(null);
    open(path);
  };

  const dropHandlers = {
    onDragEnter: (event) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      dragDepthRef.current += 1;
      setDragOver(true);
    },
    onDragOver: (event) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = atRoot || busy ? "none" : "copy";
    },
    onDragLeave: (event) => {
      if (!hasFiles(event)) return;
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) setDragOver(false);
    },
    onDrop: (event) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      dragDepthRef.current = 0;
      setDragOver(false);
      if (atRoot || busy) return;
      // A dropped folder arrives as an entry that cannot be read as a file.
      const items = Array.from(event.dataTransfer.items);
      uploadFiles(Array.from(event.dataTransfer.files).filter((_, index) => !items[index]?.webkitGetAsEntry?.()?.isDirectory));
    },
  };

  const query = filter.trim().toLowerCase();
  const shown = useMemo(() => {
    const value = (file) => Number(file[sort.key]) || 0;
    return files
      .filter((file) => !query || file.name.toLowerCase().includes(query))
      .sort((a, b) => {
        if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
        const byName = compareNames(a.name, b.name);
        return sort.key === "name" ? byName * sort.dir : (value(a) - value(b)) * sort.dir || byName;
      });
  }, [files, query, sort]);
  const folderCount = shown.filter((file) => file.isDirectory).length;
  const fileCount = shown.length - folderCount;
  const countLabel = [
    folderCount ? plural(folderCount, "folder") : "",
    fileCount ? plural(fileCount, "file") : "",
  ]
    .filter(Boolean)
    .join(", ");
  const usedShare = storage.total > 0 ? Math.min(100, (storage.used / storage.total) * 100) : 0;

  const sortHeader = (key, label, className) => {
    const active = sort.key === key;
    const Arrow = sort.dir > 0 ? ArrowUpwardRoundedIcon : ArrowDownwardRoundedIcon;
    return (
      <ButtonBase
        className={className}
        onClick={() => setSort({ key, dir: active ? -sort.dir : key === "name" ? 1 : -1 })}
        aria-label={`Sort by ${label.toLowerCase()}`}
        sx={{
          ...labelSx,
          justifyContent: key === "size" ? "flex-end" : "flex-start",
          gap: 0.25,
          py: 0.5,
          color: active ? "primary.main" : MUTED,
          borderRadius: 1,
          "&:hover": { color: active ? "primary.main" : "text.primary" },
        }}
      >
        {label}
        {active ? <Arrow sx={{ fontSize: 14 }} /> : null}
      </ButtonBase>
    );
  };

  const toolSx = {
    height: 34,
    px: 1.5,
    minWidth: 0,
    "@container files (max-width: 520px)": { px: 1, "& .tool-label": { display: "none" }, "& .MuiButton-startIcon": { m: 0 } },
  };

  return (
    <Box
      {...moveHandlers}
      sx={{
        flex: 1,
        display: "flex",
        flexDirection: "column",
        gap: 1.25,
        minWidth: 0,
        minHeight: 0,
        containerType: "inline-size",
        containerName: "files",
      }}
    >
      <Box sx={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 1, flex: "0 0 auto" }}>
        <Tooltip title="Up one folder">
          <span>
            <IconButton aria-label="Up one folder" size="small" onClick={() => open(crumbs[crumbs.length - 2].path)} disabled={atRoot || busy}>
              <ArrowUpwardRoundedIcon fontSize="small" />
            </IconButton>
          </span>
        </Tooltip>
        <Box
          component="nav"
          aria-label="Folder path"
          sx={{
            display: "flex",
            alignItems: "center",
            flex: picking ? "1 1 120px" : "1 1 200px",
            minWidth: 0,
            height: 34,
            px: 0.75,
            borderRadius: 5,
            bgcolor: "rgba(255,255,255,0.05)",
            overflowX: "auto",
            scrollbarWidth: "none",
            "&::-webkit-scrollbar": { display: "none" },
          }}
        >
          {crumbs.map((crumb, index) => {
            const last = index === crumbs.length - 1;
            return (
              <React.Fragment key={crumb.path}>
                {index > 0 ? <ChevronRightRoundedIcon sx={{ fontSize: 16, color: "rgba(255,255,255,0.35)", flex: "0 0 auto" }} /> : null}
                <ButtonBase
                  onClick={() => open(crumb.path)}
                  disabled={last}
                  aria-current={last ? "page" : undefined}
                  // What is dragged here goes into that folder. The disks
                  // themselves are not a folder.
                  data-drop={last || index === 0 ? undefined : crumb.path}
                  sx={{
                    "&.drop-here": dropHereSx,
                    flex: "0 0 auto",
                    gap: 0.5,
                    px: 0.75,
                    py: 0.25,
                    borderRadius: 1,
                    fontSize: "0.8125rem",
                    fontWeight: last ? 700 : 500,
                    color: last ? "text.primary" : MUTED,
                    whiteSpace: "nowrap",
                    maxWidth: 220,
                    "&:hover": { color: "primary.main", bgcolor: "rgba(255,255,255,0.06)" },
                  }}
                >
                  {index === 0 ? <StorageRoundedIcon sx={{ fontSize: 16 }} /> : null}
                  <Box component="span" sx={{ overflow: "hidden", textOverflow: "ellipsis" }}>
                    {crumb.label}
                  </Box>
                </ButtonBase>
              </React.Fragment>
            );
          })}
        </Box>
        <SearchField
          value={filter}
          onChange={setFilter}
          label="Filter this folder"
          clearLabel="Clear filter"
          placeholder="Filter"
          height={34}
          sx={{ flex: picking ? "0 1 140px" : "0 1 200px", minWidth: 120 }}
        />
        {canChange ? (
          <Button
            variant="outlined"
            size="small"
            startIcon={<CreateNewFolderOutlinedIcon />}
            onClick={() => setAsk({ kind: "folder", name: "" })}
            disabled={busy || atRoot}
            aria-label="New folder"
            sx={{ ...pillSx, ...toolSx, fontWeight: 600, borderColor: "rgba(255,255,255,0.2)", color: "text.primary" }}
          >
            <span className="tool-label">New folder</span>
          </Button>
        ) : null}
        {picking || !canChange ? null : (
          <Button
            variant="contained"
            size="small"
            component="label"
            startIcon={<UploadRoundedIcon />}
            disabled={busy || atRoot}
            aria-label="Upload"
            sx={{ ...primaryPillSx, ...toolSx }}
          >
            <span className="tool-label">Upload</span>
            <input
              type="file"
              hidden
              multiple
              onChange={(event) => {
                const list = Array.from(event.target.files);
                // The same files can be picked again after this.
                event.target.value = "";
                uploadFiles(list);
              }}
            />
          </Button>
        )}
        {canChange && !picking ? (
          <Tooltip title={showHidden ? "Hide hidden files" : "Show hidden files"}>
            <IconButton
              aria-label="Show hidden files"
              aria-pressed={showHidden}
              size="small"
              onClick={toggleHidden}
              sx={{ color: showHidden ? "primary.main" : MUTED }}
            >
              {showHidden ? <VisibilityRoundedIcon fontSize="small" /> : <VisibilityOffRoundedIcon fontSize="small" />}
            </IconButton>
          </Tooltip>
        ) : null}
        {picking ? null : (
          <Tooltip title="Refresh">
            <span>
              <IconButton aria-label="Refresh" size="small" onClick={() => open(path)} disabled={busy}>
                <RefreshRoundedIcon fontSize="small" />
              </IconButton>
            </span>
          </Tooltip>
        )}
      </Box>

      {error ? (
        <Alert severity="error" sx={{ flex: "0 0 auto", py: 0 }} onClose={() => setError("")}>
          {error}
        </Alert>
      ) : null}

      <Box
        {...(picking || !canChange ? null : dropHandlers)}
        sx={{
          position: "relative",
          flex: "1 1 auto",
          minHeight: 0,
          display: "flex",
          flexDirection: "column",
          borderRadius: 2,
          bgcolor: "rgba(255,255,255,0.03)",
          border: "1px solid rgba(255,255,255,0.06)",
          overflow: "hidden",
        }}
      >
        {!atRoot ? (
          <Box sx={{ ...gridSx, px: 1.5, pt: 0.75, pb: 0.25, borderBottom: "1px solid rgba(255,255,255,0.06)", flex: "0 0 auto" }}>
            {sortHeader("name", "Name")}
            {sortHeader("size", "Size", "col-size")}
            {sortHeader("modified", "Modified", "col-modified")}
            <span />
          </Box>
        ) : null}
        <Box sx={{ flex: "1 1 auto", minHeight: 0, overflowY: "auto", overflowX: "hidden", p: 0.5, ...rowsSx, ...scrollbarSx }}>
          {loading ? (
            [0, 1, 2, 3, 4, 5].map((key) => (
              <Box key={key} sx={{ display: "flex", alignItems: "center", gap: 1.5, height: 44, px: 1.5 }}>
                <Skeleton variant="rounded" width={28} height={28} sx={{ flex: "0 0 auto" }} />
                <Skeleton sx={{ flex: "1 1 auto", maxWidth: `${70 - key * 7}%` }} />
              </Box>
            ))
          ) : shown.length === 0 ? (
            <EmptyState
              icon={FolderOpenRoundedIcon}
              title={query ? "Nothing matches" : atRoot ? "No disks found" : "This folder is empty"}
              detail={
                query
                  ? `No names here contain “${filter.trim()}”.`
                  : atRoot || (!picking && !canChange)
                  ? ""
                  : picking
                  ? "It's yours to fill."
                  : "Drop files here or press Upload."
              }
            />
          ) : (
            shown.map((file) => (
              <FileRow
                key={file.path}
                file={file}
                disk={atRoot}
                picking={picking}
                movable={canMove}
                onOpen={openFile}
                onMenu={openMenu}
              />
            ))
          )}
        </Box>
        {dragOver ? (
          <Box
            sx={(theme) => ({
              position: "absolute",
              inset: 6,
              borderRadius: 2,
              border: "2px dashed",
              borderColor: atRoot || busy ? "rgba(255,255,255,0.3)" : "primary.main",
              bgcolor: atRoot || busy ? "rgba(0,0,0,0.6)" : alpha(theme.palette.primary.main, 0.12),
              backdropFilter: "blur(2px)",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              gap: 1,
              pointerEvents: "none",
              color: atRoot || busy ? MUTED : "primary.main",
            })}
          >
            <UploadRoundedIcon sx={{ fontSize: 40 }} />
            <Typography sx={{ fontWeight: 700 }}>
              {atRoot ? "Open a folder to upload into it" : busy ? "Wait for the current transfer to finish" : `Drop to upload to ${folderName}`}
            </Typography>
          </Box>
        ) : null}
      </Box>

      {upload ? (
        <Box sx={{ flex: "0 0 auto" }}>
          <Box sx={{ display: "flex", justifyContent: "space-between", gap: 1, mb: 0.5, fontSize: "0.75rem", color: MUTED }}>
            <Typography noWrap sx={{ fontSize: "inherit" }}>{`Uploading ${upload.label}`}</Typography>
            <Typography sx={{ fontSize: "inherit", fontVariantNumeric: "tabular-nums", flex: "0 0 auto" }}>{`${upload.percent}%`}</Typography>
          </Box>
          <LinearProgress
            variant="determinate"
            value={upload.percent}
            sx={{ height: 4, borderRadius: 2, bgcolor: "rgba(255,255,255,0.1)", "& .MuiLinearProgress-bar": { borderRadius: 2 } }}
          />
        </Box>
      ) : null}
      <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, flex: "0 0 auto", minHeight: 20, fontSize: "0.75rem", color: MUTED }}>
        <Typography noWrap sx={{ fontSize: "inherit", flex: "1 1 auto", minWidth: 0 }}>
          {loading
            ? "Loading…"
            : [countLabel || (atRoot ? "" : "Empty"), query ? "filtered" : "", showHidden ? "showing hidden files" : ""]
                .filter(Boolean)
                .join(" · ")}
        </Typography>
        {storage.total > 0 ? (
          <>
            <Box sx={{ width: 72, height: 4, borderRadius: 2, bgcolor: "rgba(255,255,255,0.1)", overflow: "hidden", flex: "0 0 auto" }}>
              <Box
                style={{ width: `${usedShare}%` }}
                sx={{
                  height: "100%",
                  bgcolor: usedShare >= 90 ? "error.main" : usedShare >= 80 ? "#ffb020" : "primary.main",
                }}
              />
            </Box>
            <Typography noWrap sx={{ fontSize: "inherit", fontVariantNumeric: "tabular-nums", flex: "0 0 auto" }}>
              {bytesToHumanReadable(storage.free)} free of {bytesToHumanReadable(storage.total)}
            </Typography>
          </>
        ) : null}
      </Box>
      {picking ? (
        <Box sx={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 1, flex: "0 0 auto" }}>
          <Button onClick={onCancelPick}>
            Cancel
          </Button>
          <Button
            variant="contained"
            disabled={atRoot || loading}
            onClick={() => onPickFolder({ path, name: folderName })}
            sx={{ ...primaryPillSx, maxWidth: "70%" }}
          >
            <Box component="span" sx={{ overflow: "hidden", textOverflow: "ellipsis" }}>
              {atRoot ? "Open a folder" : `${pickVerb} ${folderName}`}
            </Box>
          </Button>
        </Box>
      ) : null}

      {menu ? (
        <Menu
          open
          onClose={() => setMenu(null)}
          anchorReference="anchorPosition"
          anchorPosition={{ top: menu.top, left: menu.left }}
        >
          <MenuItem onClick={fromMenu(openFile)}>
            <ListItemIcon>
              <OpenInNewRoundedIcon fontSize="small" />
            </ListItemIcon>
            Open
          </MenuItem>
          {menu.file.isDirectory ? null : (
            <MenuItem onClick={fromMenu((file) => follow(file, true, showHidden))}>
              <ListItemIcon>
                <DownloadRoundedIcon fontSize="small" />
              </ListItemIcon>
              Download
            </MenuItem>
          )}
          {canChange ? (
            <MenuItem onClick={fromMenu((file) => setAsk({ kind: "rename", file, name: file.name }))}>
              <ListItemIcon>
                <EditIcon fontSize="small" />
              </ListItemIcon>
              Rename
            </MenuItem>
          ) : null}
          {canChange ? (
            <MenuItem onClick={fromMenu(setMoving)}>
              <ListItemIcon>
                <DriveFileMoveRoundedIcon fontSize="small" />
              </ListItemIcon>
              Move to…
            </MenuItem>
          ) : null}
          {canChange ? (
            <MenuItem onClick={fromMenu((file) => setAsk({ kind: "delete", file, name: file.name }))} sx={{ color: "error.main" }}>
              <ListItemIcon sx={{ color: "error.main" }}>
                <DeleteIcon fontSize="small" />
              </ListItemIcon>
              Delete
            </MenuItem>
          ) : null}
        </Menu>
      ) : null}

      {unlocking ? (
        <UnlockDialog
          onCancel={() => setUnlocking(false)}
          onDone={() => {
            setUnlocking(false);
            pressedRef.current = true;
            setWantsHidden(true);
          }}
        />
      ) : null}
      {ask ? <AskDialog ask={ask} folderName={folderName} onChange={setAsk} onCancel={() => setAsk(null)} onGo={finish} /> : null}
      {moving ? (
        <FolderPicker
          title={`Move ${moving.name}`}
          pickVerb="Move to"
          startPath={path}
          onClose={() => setMoving(null)}
          onPick={(folder) => {
            setMoving(null);
            moveInto(moving, folder.path);
          }}
        />
      ) : null}
    </Box>
  );
}

// UnlockDialog asks for the terminal's password, which is what hidden files
// take away from home.
function UnlockDialog({ onCancel, onDone }) {
  const [password, setPassword] = useState("");
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const unlock = async () => {
    setBusy(true);
    setError("");
    try {
      await unlockFiles(password);
      onDone();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  return (
    <Prompt
      icon={VisibilityRoundedIcon}
      title="Show hidden files"
      detail="You're away from home, so this one takes the terminal password."
      onClose={onCancel}
      go="Show them"
      going="Checking"
      busy={busy}
      ready={password !== ""}
      onGo={unlock}
      error={error}
    >
      <PasswordField
        label="Terminal password"
        value={password}
        onChange={setPassword}
        shown={shown}
        onToggle={() => setShown(!shown)}
        disabled={busy}
        autoComplete="current-password"
        autoFocus
      />
    </Prompt>
  );
}

// AskDialog asks for a new folder's name, a new name for a file, or whether
// to delete it.
function AskDialog({ ask, folderName, onChange, onCancel, onGo }) {
  const { kind, file, name } = ask;
  const ready = kind === "delete" || (name.trim() !== "" && name.trim() !== file?.name);
  const what = file?.isDirectory ? "folder" : "file";
  const about = {
    folder: { icon: CreateNewFolderOutlinedIcon, title: `New folder in ${folderName}` },
    rename: { icon: EditIcon, title: `Rename this ${what}` },
    delete: {
      danger: true,
      icon: DeleteIcon,
      title: `Delete this ${what}?`,
      detail: `${file?.name} goes for good${file?.isDirectory ? ", with everything in it" : ""}. This can't be undone.`,
      cancel: "Keep it",
    },
  }[kind];
  return (
    <Prompt
      {...about}
      onClose={onCancel}
      go={kind === "folder" ? "Create" : kind === "rename" ? "Rename" : "Delete"}
      onGo={onGo}
      ready={ready}
    >
      {kind === "delete" ? null : (
        <TextField
          autoFocus
          size="small"
          label={kind === "folder" ? "Folder name" : "Name"}
          fullWidth
          value={name}
          onChange={(event) => onChange({ ...ask, name: event.target.value })}
        />
      )}
    </Prompt>
  );
}
