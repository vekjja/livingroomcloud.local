import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import {
  Alert,
  Box,
  Button,
  ButtonBase,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  InputBase,
  LinearProgress,
  ListItemIcon,
  Menu,
  MenuItem,
  Skeleton,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import { alpha, useTheme } from "@mui/material/styles";
import { getFetchOptions, buildApiUrl, buildWebSocketUrl } from "../../../utils/api";
import ArrowDownwardRoundedIcon from "@mui/icons-material/ArrowDownwardRounded";
import ArrowUpwardRoundedIcon from "@mui/icons-material/ArrowUpwardRounded";
import ChevronRightRoundedIcon from "@mui/icons-material/ChevronRightRounded";
import CloseRoundedIcon from "@mui/icons-material/CloseRounded";
import CodeRoundedIcon from "@mui/icons-material/CodeRounded";
import CreateNewFolderOutlinedIcon from "@mui/icons-material/CreateNewFolderOutlined";
import DescriptionOutlinedIcon from "@mui/icons-material/DescriptionOutlined";
import DownloadRoundedIcon from "@mui/icons-material/DownloadRounded";
import FolderOpenRoundedIcon from "@mui/icons-material/FolderOpenRounded";
import FolderRoundedIcon from "@mui/icons-material/FolderRounded";
import FolderZipOutlinedIcon from "@mui/icons-material/FolderZipOutlined";
import HomeRoundedIcon from "@mui/icons-material/HomeRounded";
import ImageOutlinedIcon from "@mui/icons-material/ImageOutlined";
import InsertDriveFileOutlinedIcon from "@mui/icons-material/InsertDriveFileOutlined";
import MoreVertIcon from "@mui/icons-material/MoreVert";
import MovieOutlinedIcon from "@mui/icons-material/MovieOutlined";
import MusicNoteRoundedIcon from "@mui/icons-material/MusicNoteRounded";
import OpenInNewRoundedIcon from "@mui/icons-material/OpenInNewRounded";
import RefreshRoundedIcon from "@mui/icons-material/RefreshRounded";
import SearchRoundedIcon from "@mui/icons-material/SearchRounded";
import StorageRoundedIcon from "@mui/icons-material/StorageRounded";
import SubtitlesOutlinedIcon from "@mui/icons-material/SubtitlesOutlined";
import UploadRoundedIcon from "@mui/icons-material/UploadRounded";
import { getDeleteIcon, getEditIcon } from "../../../utils/theme";
import { moduleScrollbarSx } from "../../modules/moduleConfig";
import { notify } from "../../../utils/notify";

const MUTED = "rgba(255, 255, 255, 0.62)";

// The icon and color a file gets from its extension.
const FILE_KINDS = [
  [/\.(mp4|mkv|mov|avi|webm|m4v|wmv|ts)$/i, MovieOutlinedIcon, "#b388ff", "Video"],
  [/\.(mp3|flac|wav|ogg|m4a|aac)$/i, MusicNoteRoundedIcon, "#4dd0e1", "Audio"],
  [/\.(jpe?g|png|gif|webp|svg|bmp|heic)$/i, ImageOutlinedIcon, "#81c784", "Image"],
  [/\.(zip|tar|gz|tgz|rar|7z|bz2|xz)$/i, FolderZipOutlinedIcon, "#ffb74d", "Archive"],
  [/\.(srt|vtt|ass|sub)$/i, SubtitlesOutlinedIcon, "#f48fb1", "Subtitles"],
  [/\.(json|js|py|go|sh|ya?ml|html?|css|xml|conf|config|ini)$/i, CodeRoundedIcon, "#64b5f6", "Code"],
  [/\.(txt|log|md|csv|nfo|pdf|docx?)$/i, DescriptionOutlinedIcon, "#b0bec5", "Document"],
];

function kindOf(file, disk, accent) {
  if (file?.isDirectory) {
    if (disk) return { Icon: file.home ? HomeRoundedIcon : StorageRoundedIcon, color: accent, label: "Disk" };
    return { Icon: FolderRoundedIcon, color: accent, label: "Folder" };
  }
  const name = String(file?.name || "");
  for (const [pattern, Icon, color, label] of FILE_KINDS) {
    if (pattern.test(name)) return { Icon, color, label };
  }
  return { Icon: InsertDriveFileOutlinedIcon, color: "#9e9e9e", label: "File" };
}

// Today shows the time. Any other day shows the date.
function formatModified(ms) {
  const when = Number(ms) || 0;
  if (!when) return "—";
  const date = new Date(when);
  const now = new Date();
  if (date.toDateString() === now.toDateString()) {
    return date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  }
  const options = { month: "short", day: "numeric" };
  if (date.getFullYear() !== now.getFullYear()) options.year = "numeric";
  return date.toLocaleDateString(undefined, options);
}

// Helper function to format bytes
const fileTransferError = (code) => {
  switch (code) {
    case "protected":
      return "That file is protected";
    case "sd_not_mounted":
      return "Media library is not available";
    case "lfs_not_mounted":
      return "System storage is not available";
    case "file_open_failed":
      return "Could not open the file";
    case "write_failed":
      return "Write failed";
    case "invalid_name":
      return "Invalid file name";
    case "invalid_path":
      return "Invalid path";
    case "is_directory":
      return "That path is a directory";
    case "no_active_upload":
      return "Upload was interrupted";
    case "no_active_download":
      return "Download was interrupted";
    case "unknown_cmd":
      return "The server does not support that command";
    default:
      return code || "Transfer failed";
  }
};

const mimeForFile = (name) => {
  const lower = (name || "").toLowerCase();
  if (lower.endsWith(".txt") || lower.endsWith(".log") || lower.endsWith(".csv")) {
    return "text/plain";
  }
  if (lower.endsWith(".json")) return "application/json";
  if (lower.endsWith(".html") || lower.endsWith(".htm")) return "text/html";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".svg")) return "image/svg+xml";
  if (lower.endsWith(".pdf")) return "application/pdf";
  if (lower.endsWith(".mp3")) return "audio/mpeg";
  if (lower.endsWith(".wav")) return "audio/wav";
  if (lower.endsWith(".mp4")) return "video/mp4";
  return "application/octet-stream";
};

const formatBytes = (bytes) => {
  if (bytes === 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + " " + sizes[i];
};

/**
 * The file browser. Given onPickFolder it becomes a folder chooser: folders
 * open, files are shown but do nothing, and a button hands back the folder
 * that is open. startPath is the folder the chooser opens at.
 */
const FileBrowserComponent = ({ config, deviceOnline, controlWs, onPickFolder, onCancelPick, startPath = "" }) => {
  const theme = useTheme();
  const picking = typeof onPickFolder === "function";
  const DeleteIcon = getDeleteIcon(theme);
  const EditIcon = getEditIcon(theme);

  // Check if we should use WebSocket (when controlWs is available and open)
  const useWebSocket = controlWs && controlWs.readyState === WebSocket.OPEN;

  // State management
  const [files, setFiles] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  // What went well is a notification. What went wrong stays on screen.
  const setInfo = (message) => {
    if (message) notify(message, { severity: "success" });
  };
  const [filter, setFilter] = useState("");
  const [sort, setSort] = useState({ key: "name", dir: 1 });
  const [dragOver, setDragOver] = useState(false);
  const [uploadLabel, setUploadLabel] = useState("");
  const dragDepthRef = useRef(0);
  const [newFolderDialog, setNewFolderDialog] = useState({
    open: false,
    folderName: "",
  });
  const [currentPath, setCurrentPath] = useState("/");
  const [fileSystem, setFileSystem] = useState("disk");
  const [volumes, setVolumes] = useState([]);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [isUploading, setIsUploading] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState(0);
  const [isDownloading, setIsDownloading] = useState(false);
  const [downloadingFileName, setDownloadingFileName] = useState("");
  const [downloadIndeterminate, setDownloadIndeterminate] = useState(false);
  const [storageInfo, setStorageInfo] = useState({
    total: 0,
    used: 0,
    free: 0,
    loading: false,
  });
  const [renameDialog, setRenameDialog] = useState({
    open: false,
    file: null,
    newName: "",
  });
  const [deleteDialog, setDeleteDialog] = useState({ open: false, files: [] });
  const [contextMenu, setContextMenu] = useState({
    mouseX: null,
    mouseY: null,
    file: null,
  });

  // Refs for cleanup and request management
  const abortControllerRef = useRef(null);
  const mediaXferRef = useRef(null);
  const listSeqRef = useRef(0);
  const openedRef = useRef(false);

  // Helper to send WebSocket command and wait for response
  const sendWsCommand = useCallback(
    (cmd) => {
      if (!controlWs || controlWs.readyState !== WebSocket.OPEN) {
        return Promise.reject(new Error("WebSocket not connected"));
      }

      if (typeof controlWs.sendCommand !== "function") {
        return Promise.reject(
          new Error("WebSocket sendCommand method not available")
        );
      }

      return controlWs.sendCommand(cmd, 10000);
    },
    [controlWs]
  );

  // Helper function to reset download state
  const resetDownloadState = useCallback(() => {
    setIsDownloading(false);
    setDownloadProgress(0);
    setDownloadingFileName("");
    setDownloadIndeterminate(false);
    mediaXferRef.current = null;
  }, []);

  // Cleanup function for aborting requests
  useEffect(() => {
    return () => {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      if (mediaXferRef.current) {
        mediaXferRef.current.close();
        mediaXferRef.current = null;
      }
    };
  }, []);

  // Generic fetch with retry logic
  const fetchWithRetry = useCallback(
    async (url, options = {}, retries = 2, timeout = 10000) => {
      for (let i = 0; i <= retries; i++) {
        try {
          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), timeout);

          const response = await fetch(
            url,
            getFetchOptions({ ...options, signal: controller.signal })
          );

          clearTimeout(timeoutId);

          if (!response.ok) {
            throw new Error(`HTTP ${response.status}: ${response.statusText}`);
          }

          return response;
        } catch (err) {
          if (i === retries) throw err;
          if (err.name === "AbortError") {
            throw new Error("Request timed out");
          }
          // Wait before retry (exponential backoff)
          await new Promise((resolve) => setTimeout(resolve, 500 * (i + 1)));
        }
      }
    },
    []
  );

  const openMediaSocket = useCallback(() => {
    const mdnsHostname = config?.hostname || config?.deviceName || null;
    const url = buildWebSocketUrl("/ws/media", mdnsHostname);
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      ws.binaryType = "arraybuffer";
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try {
          ws.close();
        } catch {
          // ignore
        }
        reject(new Error("Cannot connect to device"));
      }, 8000);
      ws.onopen = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(ws);
      };
      ws.onerror = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(new Error("Cannot connect to device"));
      };
    });
  }, [config]);

  const pullFile = useCallback(
    (file, onProgress) => {
      return openMediaSocket().then(
        (ws) =>
          new Promise((resolve, reject) => {
            if (mediaXferRef.current && mediaXferRef.current !== ws) {
              try {
                mediaXferRef.current.close();
              } catch {
                // ignore
              }
            }
            mediaXferRef.current = ws;
            const parts = [];
            let received = 0;
            let total = file?.size || 0;
            let eof = false;
            let settled = false;
            let idle;
            const finish = (err, blob) => {
              if (settled) return;
              settled = true;
              clearTimeout(idle);
              if (mediaXferRef.current === ws) mediaXferRef.current = null;
              try {
                ws.close();
              } catch {
                // ignore
              }
              if (err) reject(err);
              else resolve(blob);
            };
            const bump = () => {
              clearTimeout(idle);
              idle = setTimeout(
                () => finish(new Error("Request timed out")),
                30000
              );
            };
            bump();
            ws.onerror = () => finish(new Error("Network error"));
            ws.onclose = () => finish(new Error("Connection closed"));
            ws.onmessage = (ev) => {
              bump();
              if (ev.data instanceof ArrayBuffer) {
                parts.push(ev.data);
                received += ev.data.byteLength;
                if (total > 0 && onProgress) {
                  onProgress(
                    Math.min(100, Math.round((received / total) * 100))
                  );
                }
                if (eof) {
                  finish(
                    null,
                    new Blob(parts, { type: "application/octet-stream" })
                  );
                } else if (ws.readyState === WebSocket.OPEN) {
                  ws.send(JSON.stringify({ cmd: "file_down_next" }));
                }
                return;
              }
              if (typeof ev.data !== "string") return;
              let msg;
              try {
                msg = JSON.parse(ev.data);
              } catch {
                return;
              }
              if (msg.ok === false) {
                finish(new Error(fileTransferError(msg.error)));
                return;
              }
              if (msg.type === "file_down_start") {
                total = msg.size || total || 0;
                if (ws.readyState === WebSocket.OPEN) {
                  ws.send(JSON.stringify({ cmd: "file_down_next" }));
                }
                return;
              }
              if (msg.type === "file_chunk" && (msg.len || 0) === 0) {
                finish(
                  null,
                  new Blob(parts, { type: "application/octet-stream" })
                );
              } else if (msg.type === "file_chunk") {
                eof = !!msg.eof;
              }
            };
            ws.send(
              JSON.stringify({
                cmd: "file_down_start",
                fs: fileSystem,
                path: file.path,
              })
            );
          })
      );
    },
    [openMediaSocket, fileSystem]
  );

  const uploadViaMedia = useCallback(
    (file) => {
      return openMediaSocket().then(
        (ws) =>
          new Promise((resolve, reject) => {
            if (mediaXferRef.current && mediaXferRef.current !== ws) {
              try {
                mediaXferRef.current.close();
              } catch {
                // ignore
              }
            }
            mediaXferRef.current = ws;
            let settled = false;
            let idle;
            const finish = (err) => {
              if (settled) return;
              settled = true;
              clearTimeout(idle);
              if (mediaXferRef.current === ws) mediaXferRef.current = null;
              try {
                ws.close();
              } catch {
                // ignore
              }
              if (err) reject(err);
              else resolve();
            };
            const bump = () => {
              clearTimeout(idle);
              idle = setTimeout(
                () => finish(new Error("Request timed out")),
                30000
              );
            };
            const sendSlice = (offset, chunkSize) => {
              const size = chunkSize || 8192;
              const end = Math.min(offset + size, file.size);
              if (end <= offset) return;
              file
                .slice(offset, end)
                .arrayBuffer()
                .then((buf) => {
                  if (settled || ws.readyState !== WebSocket.OPEN) return;
                  ws.send(buf);
                })
                .catch((err) => finish(err));
            };
            bump();
            ws.onerror = () => finish(new Error("Network error"));
            ws.onclose = () => finish(new Error("Connection closed"));
            ws.onmessage = (ev) => {
              bump();
              if (typeof ev.data !== "string") return;
              let msg;
              try {
                msg = JSON.parse(ev.data);
              } catch {
                return;
              }
              if (msg.ok === false) {
                finish(new Error(fileTransferError(msg.error)));
                return;
              }
              if (msg.type === "file_up_start") {
                if (file.size > 0) sendSlice(0, msg.chunkSize || 8192);
                return;
              }
              if (msg.type === "file_up_ack") {
                const offset = msg.offset || 0;
                if (file.size > 0) {
                  setUploadProgress(
                    Math.min(100, Math.round((offset / file.size) * 100))
                  );
                }
                sendSlice(offset, msg.chunkSize || 8192);
                return;
              }
              if (msg.type === "file_up_done") {
                setUploadProgress(100);
                finish(null);
              }
            };
            ws.send(
              JSON.stringify({
                cmd: "file_up_start",
                fs: fileSystem,
                path: currentPath,
                name: file.name,
                size: file.size,
              })
            );
          })
      );
    },
    [openMediaSocket, fileSystem, currentPath]
  );

  // Open a file by pulling it over the media socket, then showing the blob.
  // The blank tab is opened in this click so the browser still treats it as
  // a user gesture after the transfer finishes.
  const openFileWithAuth = useCallback(
    (file) => {
      const tab = window.open("about:blank", "_blank");
      if (!tab) {
        setError(
          "Popup blocked. Please allow popups for this site, or try downloading the file instead."
        );
        return;
      }
      try {
        tab.document.title = file?.name || "File";
      } catch {
        // ignore
      }
      setIsDownloading(true);
      setDownloadProgress(0);
      setDownloadingFileName(file.name);
      setDownloadIndeterminate(false);
      setError(null);
      pullFile(file, (pct) => {
        setDownloadProgress(pct);
        setDownloadIndeterminate(false);
      })
        .then((blob) => {
          const typed = new Blob([blob], { type: mimeForFile(file?.name) });
          const url = URL.createObjectURL(typed);
          tab.location.href = url;
          setTimeout(() => URL.revokeObjectURL(url), 60000);
        })
        .catch((err) => {
          try {
            tab.close();
          } catch {
            // ignore
          }
          setError(`Failed to open file: ${err.message}`);
        })
        .finally(() => {
          resetDownloadState();
        });
    },
    [pullFile, resetDownloadState]
  );

  const downloadFileWithAuth = useCallback(
    async (file) => {
      setIsDownloading(true);
      setDownloadProgress(0);
      setDownloadingFileName(file.name);
      setDownloadIndeterminate(false);
      setError(null);
      try {
        const blob = await pullFile(file, (pct) => {
          setDownloadProgress(pct);
          setDownloadIndeterminate(false);
        });
        const downloadBlob = new Blob([blob], {
          type: "application/octet-stream",
        });
        const blobUrl = URL.createObjectURL(downloadBlob);
        const a = document.createElement("a");
        a.href = blobUrl;
        a.download = file?.name || "download";
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
        setInfo(`Downloaded ${file.name}`);
      } catch (err) {
        setError(`Failed to download file: ${err.message}`);
        throw err;
      } finally {
        resetDownloadState();
      }
    },
    [pullFile, resetDownloadState]
  );

  // Fetch storage information
  const fetchStorageInfo = useCallback(
    async (fs = fileSystem, path = currentPath) => {
      setStorageInfo((prev) => ({ ...prev, loading: true }));

      try {
        if (useWebSocket) {
          // Use WebSocket
          const response = await sendWsCommand({
            cmd: "get_storage",
            fs: fs,
            path,
          });
          setStorageInfo({
            total: response.total || 0,
            used: response.used || 0,
            free: response.free || 0,
            loading: false,
          });
        } else {
          // Use HTTP
          const mdnsHostname = config?.hostname || config?.deviceName;
          const storageUrl = buildApiUrl(
            `/api/storage?fs=${encodeURIComponent(fs)}&path=${encodeURIComponent(path)}`,
            mdnsHostname
          );
          const response = await fetchWithRetry(storageUrl);
          const data = await response.json();
          setStorageInfo({
            total: data.total || 0,
            used: data.used || 0,
            free: data.free || 0,
            loading: false,
          });
        }
      } catch (err) {
        console.error(`💾 Failed to fetch storage info: ${err.message}`);
        setStorageInfo((prev) => ({ ...prev, loading: false }));
      }
    },
    [fileSystem, currentPath, fetchWithRetry, useWebSocket, sendWsCommand, config]
  );

  // Fetch files with retry and better error handling
  const fetchFiles = useCallback(
    async (path = currentPath, fs = fileSystem) => {
      const seq = (listSeqRef.current += 1);
      setLoading(true);
      setError(null);

      try {
        if (useWebSocket) {
          // Use WebSocket
          const response = await sendWsCommand({
            cmd: "list_files",
            fs: fs,
            path: path,
          });
          if (seq !== listSeqRef.current) return;
          const listed = response.files || [];
          if (path === "/") setVolumes(listed.filter((file) => file.isDirectory));
          setFiles(listed);
          setCurrentPath(path);
          setFileSystem(fs);
          fetchStorageInfo(fs, path);
          return listed;
        } else {
          // Use HTTP
          const mdnsHostname = config?.hostname || config?.deviceName;
          const filesUrl = buildApiUrl(
            `/api/files?fs=${fs}&path=${encodeURIComponent(path)}`,
            mdnsHostname
          );
          const response = await fetchWithRetry(filesUrl);

          const data = await response.json();
          if (seq !== listSeqRef.current) return;
          const listed = data.files || [];
          if (path === "/") setVolumes(listed.filter((file) => file.isDirectory));
          setFiles(listed);
          setCurrentPath(path);
          setFileSystem(fs);
          fetchStorageInfo(fs, path);
          return listed;
        }
      } catch (err) {
        if (seq !== listSeqRef.current) return;
        let errorMsg = "Failed to load files";
        if (
          err.message === "Request timed out" ||
          err.message.includes("timed out")
        ) {
          errorMsg = "Device is busy. Please wait a moment and try again.";
        } else if (
          err.message.includes("NetworkError") ||
          err.message.includes("fetch") ||
          err.message.includes("WebSocket")
        ) {
          errorMsg = "Cannot connect to device. Check your connection.";
        } else {
          errorMsg = `Failed to load files: ${err.message}`;
        }
        setError(errorMsg);
        console.error("📁 Error fetching files:", err);
      } finally {
        if (seq === listSeqRef.current) setLoading(false);
      }
    },
    [fetchStorageInfo, fetchWithRetry, useWebSocket, sendWsCommand, config]
  );

  // Handle file click
  const handleFileClick = (file) => {
    if (file.isDirectory) {
      const newPath =
        file.path ||
        (currentPath.endsWith("/")
          ? currentPath + file.name
          : currentPath + "/" + file.name);
      fetchFiles(newPath, fileSystem);
    } else if (!picking) {
      openFileWithAuth(file);
    }
  };

  // Handle new folder creation
  const handleCreateFolder = async () => {
    if (!newFolderDialog.folderName.trim()) {
      setError("Please enter a folder name");
      return;
    }

    setLoading(true);
    setError(null);

    try {
      if (useWebSocket) {
        // Use WebSocket
        await sendWsCommand({
          cmd: "mkdir",
          fs: fileSystem,
          path: currentPath,
          name: newFolderDialog.folderName.trim(),
        });
      } else {
        // Use HTTP
        const mdnsHostname = config?.hostname || config?.deviceName;
        const mkdirUrl = buildApiUrl("/api/files/mkdir", mdnsHostname);
        await fetchWithRetry(mkdirUrl, {
          method: "POST",
          body: JSON.stringify({
            fs: fileSystem,
            path: currentPath,
            name: newFolderDialog.folderName.trim(),
          }),
        });
      }

      setNewFolderDialog({ open: false, folderName: "" });
      fetchFiles(currentPath, fileSystem);
      setInfo(`Created folder ${newFolderDialog.folderName.trim()}`);
    } catch (err) {
      setError(`Failed to create folder: ${err.message}`);
    } finally {
      setLoading(false);
    }
  };

  // Context menu handlers
  const handleContextMenu = (event, file) => {
    event.preventDefault();
    if (picking) return;
    setContextMenu({
      mouseX: event.clientX - 2,
      mouseY: event.clientY - 4,
      file: file,
    });
  };

  const handleContextMenuClose = () => {
    setContextMenu({
      mouseX: null,
      mouseY: null,
      file: null,
    });
  };

  const handleRename = () => {
    if (contextMenu.file) {
      setRenameDialog({
        open: true,
        file: contextMenu.file,
        newName: contextMenu.file.name,
      });
    }
    handleContextMenuClose();
  };

  const handleDelete = () => {
    if (contextMenu.file) {
      setDeleteDialog({ open: true, files: [contextMenu.file] });
    }
    handleContextMenuClose();
  };

  // Rename file
  const handleRenameSubmit = async () => {
    if (!renameDialog.file || !renameDialog.newName.trim()) return;

    try {
      if (useWebSocket) {
        // Use WebSocket
        await sendWsCommand({
          cmd: "rename_file",
          fs: fileSystem,
          oldPath: renameDialog.file.path,
          newName: renameDialog.newName.trim(),
        });
      } else {
        // Use HTTP
        const mdnsHostname = config?.hostname || config?.deviceName;
        const renameUrl = buildApiUrl(
          `/api/files/rename?fs=${encodeURIComponent(
            fileSystem
          )}&oldPath=${encodeURIComponent(
            renameDialog.file.path
          )}&newName=${encodeURIComponent(renameDialog.newName.trim())}`,
          mdnsHostname
        );
        await fetchWithRetry(renameUrl, { method: "POST" });
      }

      setRenameDialog({ open: false, file: null, newName: "" });
      fetchFiles(currentPath, fileSystem);
      setInfo(`Renamed to ${renameDialog.newName.trim()}`);
    } catch (err) {
      setError(`Failed to rename file: ${err.message}`);
    }
  };

  // Delete files
  const handleDeleteSubmit = async () => {
    try {
      for (const file of deleteDialog.files) {
        if (useWebSocket) {
          // Use WebSocket
          await sendWsCommand({
            cmd: "delete_file",
            fs: fileSystem,
            path: file.path,
          });
        } else {
          // Use HTTP
          const mdnsHostname = config?.hostname || config?.deviceName;
          const deleteUrl = buildApiUrl(
            `/api/files/delete?fs=${encodeURIComponent(
              fileSystem
            )}&path=${encodeURIComponent(file.path)}`,
            mdnsHostname
          );
          await fetchWithRetry(deleteUrl, { method: "POST" });
        }
      }

      setDeleteDialog({ open: false, files: [] });
      fetchFiles(currentPath, fileSystem);
      setInfo(
        `${deleteDialog.files.length} ${
          deleteDialog.files.length === 1 ? "file" : "files"
        } deleted successfully`
      );
    } catch (err) {
      setDeleteDialog({ open: false, files: [] });
      setError(`Failed to delete files: ${err.message}`);
    }
  };

  // Files go up one at a time, in the order they were picked or dropped.
  const uploadFiles = async (list) => {
    const picked = Array.from(list || []).filter(Boolean);
    if (!picked.length || currentPath === "/") return;
    const total = picked.reduce((sum, file) => sum + (file.size || 0), 0);
    if (storageInfo.total > 0 && total > storageInfo.free) {
      setError(
        `Not enough space: ${formatBytes(total)} to upload, ${formatBytes(storageInfo.free)} free.`
      );
      return;
    }
    setIsUploading(true);
    setError(null);
    let done = 0;
    try {
      for (const file of picked) {
        setUploadProgress(0);
        setUploadLabel(picked.length > 1 ? `${file.name} (${done + 1} of ${picked.length})` : file.name);
        // eslint-disable-next-line no-await-in-loop
        await uploadViaMedia(file);
        done += 1;
      }
      setInfo(done === 1 ? `Uploaded ${picked[0].name}` : `Uploaded ${done} files`);
    } catch (err) {
      setError(`Upload failed${done ? ` after ${done} of ${picked.length} files` : ""}: ${err.message}`);
    } finally {
      setIsUploading(false);
      setUploadProgress(0);
      setUploadLabel("");
      fetchFiles(currentPath, fileSystem);
    }
  };

  const handleUpload = (event) => {
    const list = Array.from(event.target.files || []);
    event.target.value = "";
    uploadFiles(list);
  };

  // Navigate to parent directory
  const volumeFor = (path) =>
    volumes.find(
      (volume) => path === volume.path || path.startsWith(`${volume.path}/`)
    );

  const handleParentDirectory = () => {
    if (currentPath === "/") return;
    const volume = volumeFor(currentPath);
    if (!volume || currentPath === volume.path) {
      fetchFiles("/", fileSystem);
      return;
    }
    const parentPath = currentPath.substring(0, currentPath.lastIndexOf("/")) || "/";
    fetchFiles(parentPath.length < volume.path.length ? volume.path : parentPath, fileSystem);
  };

  // Load the root listing when the browser opens. Later device-info
  // refreshes must not send the view back to root.
  useEffect(() => {
    if (!deviceOnline) {
      openedRef.current = false;
      return;
    }
    if (!config) return;
    if (openedRef.current) return;
    openedRef.current = true;
    fetchFiles("/", "disk").then(async (listed) => {
      const home = (listed || []).find((file) => file.home && file.path);
      // A folder chosen last time may be gone. Home is the fallback.
      if (startPath && (await fetchFiles(startPath, "disk"))) return;
      if (home) fetchFiles(home.path, "disk");
    });
  }, [deviceOnline, config, fetchFiles, startPath]);

  // Show offline message but don't block the component
  const showOfflineWarning = !deviceOnline && files.length === 0;

  const fileKind = (file, disk) => kindOf(file, disk, theme.palette.primary.main);

  const atRoot = currentPath === "/";
  const busy = loading || isUploading || isDownloading;
  const currentVolume = volumeFor(currentPath);
  const folderName = atRoot
    ? "Disks"
    : currentVolume && currentPath === currentVolume.path
    ? currentVolume.name || "this disk"
    : currentPath.split("/").filter(Boolean).pop() || "this folder";

  // The path as steps: Disks, the disk, then each folder under it.
  const crumbs = [{ label: "Disks", path: "/" }];
  if (currentVolume) {
    crumbs.push({ label: currentVolume.name || currentVolume.path, path: currentVolume.path });
    let walked = currentVolume.path;
    (currentPath.startsWith(currentVolume.path) ? currentPath.slice(currentVolume.path.length) : "")
      .split("/")
      .filter(Boolean)
      .forEach((part) => {
        walked += (walked.endsWith("/") ? "" : "/") + part;
        crumbs.push({ label: part, path: walked });
      });
  }

  const query = filter.trim().toLowerCase();
  const shown = useMemo(() => {
    const list = query ? files.filter((file) => String(file.name || "").toLowerCase().includes(query)) : [...files];
    const value = (file) =>
      sort.key === "size" ? Number(file.size) || 0 : sort.key === "modified" ? Number(file.modified) || 0 : 0;
    return list.sort((a, b) => {
      if (Boolean(a.isDirectory) !== Boolean(b.isDirectory)) return a.isDirectory ? -1 : 1;
      const byValue = sort.key === "name" ? 0 : value(a) - value(b);
      const byName = String(a.name || "").localeCompare(String(b.name || ""), undefined, { sensitivity: "base", numeric: true });
      return (byValue || byName) * sort.dir || byName;
    });
  }, [files, query, sort]);
  const folderCount = shown.filter((file) => file.isDirectory).length;
  const fileCount = shown.length - folderCount;
  const countLabel = [
    folderCount ? `${folderCount} ${folderCount === 1 ? "folder" : "folders"}` : "",
    fileCount ? `${fileCount} ${fileCount === 1 ? "file" : "files"}` : "",
  ]
    .filter(Boolean)
    .join(", ");
  const usedShare = storageInfo.total > 0 ? Math.min(100, (storageInfo.used / storageInfo.total) * 100) : 0;

  const toggleSort = (key) =>
    setSort((now) => (now.key === key ? { key, dir: -now.dir } : { key, dir: key === "name" ? 1 : -1 }));

  const sortHeader = (key, label, className, align = "left") => {
    const active = sort.key === key;
    const Arrow = sort.dir > 0 ? ArrowUpwardRoundedIcon : ArrowDownwardRoundedIcon;
    return (
      <ButtonBase
        className={className}
        onClick={() => toggleSort(key)}
        aria-label={`Sort by ${label.toLowerCase()}`}
        sx={{
          justifyContent: align === "right" ? "flex-end" : "flex-start",
          gap: 0.25,
          py: 0.5,
          fontSize: "0.6875rem",
          fontWeight: 700,
          letterSpacing: 0.6,
          textTransform: "uppercase",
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

  const hasFiles = (event) => Array.from(event.dataTransfer?.types || []).includes("Files");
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
      const items = Array.from(event.dataTransfer.items || []);
      const dropped = Array.from(event.dataTransfer.files || []).filter((file, index) => {
        const entry = items[index]?.webkitGetAsEntry?.();
        return !entry || !entry.isDirectory;
      });
      uploadFiles(dropped);
    },
  };

  const toolButtonSx = {
    textTransform: "none",
    fontWeight: 600,
    borderRadius: 5,
    height: 34,
    px: 1.5,
    whiteSpace: "nowrap",
    minWidth: 0,
    "@container files (max-width: 520px)": { px: 1, "& .tool-label": { display: "none" }, "& .MuiButton-startIcon": { m: 0 } },
  };
  const COLUMNS = "minmax(0, 1fr) 96px 132px 36px";
  const rowGridSx = {
    display: "grid",
    gridTemplateColumns: COLUMNS,
    alignItems: "center",
    columnGap: 1.5,
    "@container files (max-width: 640px)": { gridTemplateColumns: "minmax(0, 1fr) 84px 36px", "& .col-modified": { display: "none" } },
    "@container files (max-width: 420px)": { gridTemplateColumns: "minmax(0, 1fr) 36px", "& .col-size": { display: "none" } },
  };

  return (
    <Box
      sx={{
        height: "100%",
        flex: 1,
        display: "flex",
        flexDirection: "column",
        gap: 1.25,
        width: "100%",
        minWidth: 0,
        minHeight: 0,
        textAlign: "left",
        containerType: "inline-size",
        containerName: "files",
      }}
    >
      {/* Path and actions */}
      <Box sx={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 1, flex: "0 0 auto" }}>
        <Tooltip title="Up one folder">
          <span>
            <IconButton aria-label="Up one folder" size="small" onClick={handleParentDirectory} disabled={atRoot || busy}>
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
                  onClick={() => fetchFiles(crumb.path, fileSystem)}
                  disabled={last}
                  aria-current={last ? "page" : undefined}
                  sx={{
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
        <Box
          sx={{
            display: "flex",
            alignItems: "center",
            gap: 0.75,
            px: 1.25,
            height: 34,
            flex: picking ? "0 1 140px" : "0 1 200px",
            minWidth: 120,
            borderRadius: 5,
            bgcolor: "rgba(255,255,255,0.07)",
            border: "1px solid transparent",
            "&:focus-within": { borderColor: "primary.main" },
          }}
        >
          <SearchRoundedIcon sx={{ fontSize: 18, color: MUTED }} />
          <InputBase
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") setFilter("");
            }}
            placeholder="Filter"
            inputProps={{ "aria-label": "Filter this folder" }}
            sx={{ flex: "1 1 auto", minWidth: 0, fontSize: "0.8125rem" }}
          />
          {filter ? (
            <IconButton size="small" aria-label="Clear filter" onClick={() => setFilter("")} sx={{ mr: -0.75 }}>
              <CloseRoundedIcon sx={{ fontSize: 16 }} />
            </IconButton>
          ) : null}
        </Box>
        <Button
          variant="outlined"
          size="small"
          startIcon={<CreateNewFolderOutlinedIcon />}
          onClick={() => setNewFolderDialog({ open: true, folderName: "" })}
          disabled={busy || atRoot}
          aria-label="New folder"
          sx={{ ...toolButtonSx, borderColor: "rgba(255,255,255,0.2)", color: "text.primary" }}
        >
          <span className="tool-label">New folder</span>
        </Button>
        {picking ? null : (
          <Button
            variant="contained"
            size="small"
            component="label"
            startIcon={<UploadRoundedIcon />}
            disabled={busy || atRoot}
            aria-label="Upload"
            sx={{ ...toolButtonSx, color: "#000", boxShadow: "none" }}
          >
            <span className="tool-label">Upload</span>
            <input type="file" hidden multiple onChange={handleUpload} />
          </Button>
        )}
        {picking ? null : (
          <Tooltip title="Refresh">
            <span>
              <IconButton aria-label="Refresh" size="small" onClick={() => fetchFiles(currentPath, fileSystem)} disabled={busy}>
                <RefreshRoundedIcon fontSize="small" />
              </IconButton>
            </span>
          </Tooltip>
        )}
      </Box>

      {showOfflineWarning ? (
        <Alert severity="warning" sx={{ flex: "0 0 auto", py: 0 }}>
          The device looks offline. Some things may not work.
        </Alert>
      ) : null}
      {error ? (
        <Alert severity="error" sx={{ flex: "0 0 auto", py: 0 }} onClose={() => setError(null)}>
          {error}
        </Alert>
      ) : null}

      {/* Files */}
      <Box
        {...(picking ? null : dropHandlers)}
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
          <Box sx={{ ...rowGridSx, px: 1.5, pt: 0.75, pb: 0.25, borderBottom: "1px solid rgba(255,255,255,0.06)", flex: "0 0 auto" }}>
            {sortHeader("name", "Name")}
            {sortHeader("size", "Size", "col-size", "right")}
            {sortHeader("modified", "Modified", "col-modified")}
            <span />
          </Box>
        ) : null}
        <Box sx={{ flex: "1 1 auto", minHeight: 0, overflowY: "auto", overflowX: "hidden", p: 0.5, ...moduleScrollbarSx }}>
          {loading ? (
            <Box sx={{ display: "flex", flexDirection: "column", gap: 0.5, p: 0.5 }}>
              {[0, 1, 2, 3, 4, 5].map((key) => (
                <Box key={key} sx={{ display: "flex", alignItems: "center", gap: 1.5, height: 44, px: 1 }}>
                  <Skeleton variant="rounded" width={28} height={28} sx={{ flex: "0 0 auto" }} />
                  <Skeleton sx={{ flex: "1 1 auto", maxWidth: `${70 - key * 7}%` }} />
                </Box>
              ))}
            </Box>
          ) : shown.length === 0 ? (
            <Box sx={{ py: 6, px: 2, textAlign: "center", color: MUTED }}>
              <FolderOpenRoundedIcon sx={{ fontSize: 44, opacity: 0.6, mb: 1 }} />
              <Typography sx={{ fontWeight: 600, color: "text.primary" }}>
                {query ? "Nothing matches" : atRoot ? "No disks found" : "This folder is empty"}
              </Typography>
              <Typography sx={{ fontSize: "0.875rem", mt: 0.5 }}>
                {query
                  ? `No names here contain “${filter.trim()}”.`
                  : atRoot
                  ? ""
                  : picking
                  ? "Downloads can be saved here."
                  : "Drop files here or press Upload."}
              </Typography>
            </Box>
          ) : (
            shown.map((file) => {
              const kind = fileKind(file, atRoot);
              // In the folder chooser a file is only there to show what the folder holds.
              const inert = picking && !file.isDirectory;
              return (
                <Box
                  key={file.path || file.name}
                  role={inert ? undefined : "button"}
                  tabIndex={inert ? undefined : 0}
                  aria-label={inert ? undefined : `${file.isDirectory ? "Open folder" : "Open"} ${file.name}`}
                  onClick={() => handleFileClick(file)}
                  onKeyDown={(event) => {
                    if (event.target !== event.currentTarget) return;
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      handleFileClick(file);
                    }
                  }}
                  onContextMenu={(event) => handleContextMenu(event, file)}
                  sx={{
                    ...rowGridSx,
                    minHeight: 44,
                    px: 1,
                    borderRadius: 1.5,
                    cursor: inert ? "default" : "pointer",
                    opacity: inert ? 0.45 : 1,
                    transition: "background-color 120ms ease",
                    "&:hover": inert ? null : { bgcolor: "rgba(255,255,255,0.06)" },
                    "&:focus-visible": { outline: "2px solid", outlineColor: "primary.main", outlineOffset: -2 },
                  }}
                >
                  <Box sx={{ display: "flex", alignItems: "center", gap: 1.25, minWidth: 0 }}>
                    <Box
                      sx={{
                        width: 30,
                        height: 30,
                        flex: "0 0 auto",
                        borderRadius: 1.25,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        color: kind.color,
                        bgcolor: alpha(kind.color, 0.14),
                      }}
                    >
                      <kind.Icon sx={{ fontSize: 18 }} />
                    </Box>
                    <Box sx={{ minWidth: 0 }}>
                      <Typography noWrap sx={{ fontSize: "0.875rem", fontWeight: file.isDirectory ? 600 : 500, lineHeight: 1.35 }}>
                        {file.name}
                      </Typography>
                      <Typography
                        noWrap
                        className="row-sub"
                        sx={{
                          display: "none",
                          fontSize: "0.75rem",
                          color: MUTED,
                          "@container files (max-width: 420px)": { display: "block" },
                        }}
                      >
                        {file.isDirectory ? kind.label : formatBytes(file.size)}
                      </Typography>
                    </Box>
                  </Box>
                  {atRoot ? null : (
                    <Typography className="col-size" noWrap sx={{ fontSize: "0.8125rem", color: MUTED, textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                      {file.isDirectory ? "—" : formatBytes(file.size)}
                    </Typography>
                  )}
                  {atRoot ? null : (
                    <Typography className="col-modified" noWrap sx={{ fontSize: "0.8125rem", color: MUTED, fontVariantNumeric: "tabular-nums" }}>
                      {formatModified(file.modified)}
                    </Typography>
                  )}
                  {atRoot ? (
                    <>
                      <span className="col-size" />
                      <span className="col-modified" />
                    </>
                  ) : null}
                  {inert ? (
                    <span />
                  ) : atRoot || picking ? (
                    <ChevronRightRoundedIcon sx={{ fontSize: 20, color: MUTED, justifySelf: "end" }} />
                  ) : (
                    <IconButton
                      size="small"
                      aria-label={`Actions for ${file.name}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        handleContextMenu(event, file);
                      }}
                      sx={{ justifySelf: "end", color: MUTED }}
                    >
                      <MoreVertIcon fontSize="small" />
                    </IconButton>
                  )}
                </Box>
              );
            })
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
              bgcolor: alpha(atRoot || busy ? "#000" : theme.palette.primary.main, atRoot || busy ? 0.6 : 0.12),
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

      {/* Transfers and storage */}
      {isUploading || isDownloading ? (
        <Box sx={{ flex: "0 0 auto" }}>
          <Box sx={{ display: "flex", justifyContent: "space-between", gap: 1, mb: 0.5, fontSize: "0.75rem", color: MUTED }}>
            <Typography noWrap sx={{ fontSize: "inherit" }}>
              {isUploading
                ? `Uploading ${uploadLabel}`
                : downloadIndeterminate || downloadProgress < 100
                ? `Loading ${downloadingFileName}`
                : `Opening ${downloadingFileName}`}
            </Typography>
            <Typography sx={{ fontSize: "inherit", fontVariantNumeric: "tabular-nums", flex: "0 0 auto" }}>
              {isUploading ? `${uploadProgress}%` : downloadIndeterminate ? "" : `${downloadProgress}%`}
            </Typography>
          </Box>
          <LinearProgress
            variant={isDownloading && downloadIndeterminate ? "indeterminate" : "determinate"}
            value={isUploading ? uploadProgress : downloadIndeterminate ? undefined : downloadProgress}
            sx={{ height: 4, borderRadius: 2, bgcolor: "rgba(255,255,255,0.1)", "& .MuiLinearProgress-bar": { borderRadius: 2 } }}
          />
        </Box>
      ) : null}
      <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, flex: "0 0 auto", minHeight: 20, fontSize: "0.75rem", color: MUTED }}>
        <Typography noWrap sx={{ fontSize: "inherit", flex: "1 1 auto", minWidth: 0 }}>
          {loading ? "Loading…" : [countLabel || (atRoot ? "" : "Empty"), query ? "filtered" : ""].filter(Boolean).join(" · ")}
        </Typography>
        {storageInfo.total > 0 ? (
          <>
            <Box sx={{ width: 72, height: 4, borderRadius: 2, bgcolor: "rgba(255,255,255,0.1)", overflow: "hidden", flex: "0 0 auto" }}>
              <Box
                sx={{
                  width: `${usedShare}%`,
                  height: "100%",
                  bgcolor: usedShare >= 90 ? "error.main" : usedShare >= 80 ? "#ffb020" : "primary.main",
                }}
              />
            </Box>
            <Typography noWrap sx={{ fontSize: "inherit", fontVariantNumeric: "tabular-nums", flex: "0 0 auto" }}>
              {formatBytes(storageInfo.free)} free of {formatBytes(storageInfo.total)}
            </Typography>
          </>
        ) : null}
      </Box>
      {picking ? (
        <Box sx={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 1, flex: "0 0 auto" }}>
          <Button onClick={() => onCancelPick?.()} sx={{ textTransform: "none" }}>
            Cancel
          </Button>
          <Button
            variant="contained"
            disabled={atRoot || loading}
            onClick={() => onPickFolder({ path: currentPath, name: folderName })}
            sx={{
              textTransform: "none",
              fontWeight: 700,
              borderRadius: 5,
              px: 2.25,
              color: "#000",
              boxShadow: "none",
              maxWidth: "70%",
            }}
          >
            <Box component="span" sx={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {atRoot ? "Open a folder" : `Save to ${folderName}`}
            </Box>
          </Button>
        </Box>
      ) : null}

      {/* Context Menu */}
      <Menu
        open={contextMenu.mouseY !== null}
        onClose={handleContextMenuClose}
        anchorReference="anchorPosition"
        anchorPosition={
          contextMenu.mouseY !== null && contextMenu.mouseX !== null
            ? { top: contextMenu.mouseY, left: contextMenu.mouseX }
            : undefined
        }
        slotProps={{ paper: { sx: { minWidth: 180, borderRadius: 2, "& .MuiMenuItem-root": { fontSize: "0.875rem" } } } }}
      >
        <MenuItem
          onClick={() => {
            const file = contextMenu.file;
            handleContextMenuClose();
            if (file) handleFileClick(file);
          }}
        >
          <ListItemIcon>
            <OpenInNewRoundedIcon fontSize="small" />
          </ListItemIcon>
          Open
        </MenuItem>
        {contextMenu.file && !contextMenu.file.isDirectory ? (
          <MenuItem
            onClick={() => {
              downloadFileWithAuth(contextMenu.file);
              handleContextMenuClose();
            }}
          >
            <ListItemIcon>
              <DownloadRoundedIcon fontSize="small" />
            </ListItemIcon>
            Download
          </MenuItem>
        ) : null}
        <MenuItem onClick={handleRename}>
          <ListItemIcon>
            <EditIcon fontSize="small" />
          </ListItemIcon>
          Rename
        </MenuItem>
        <MenuItem onClick={handleDelete} sx={{ color: "error.main" }}>
          <ListItemIcon sx={{ color: "error.main" }}>
            <DeleteIcon fontSize="small" />
          </ListItemIcon>
          Delete
        </MenuItem>
      </Menu>

      {/* Rename Dialog */}
      <Dialog
        open={renameDialog.open}
        onClose={() => setRenameDialog({ open: false, file: null, newName: "" })}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle>Rename</DialogTitle>
        <DialogContent>
          <TextField
            autoFocus
            margin="dense"
            label="Name"
            fullWidth
            variant="outlined"
            value={renameDialog.newName}
            onChange={(e) => setRenameDialog({ ...renameDialog, newName: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === "Enter") handleRenameSubmit();
            }}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setRenameDialog({ open: false, file: null, newName: "" })}>Cancel</Button>
          <Button
            onClick={handleRenameSubmit}
            variant="contained"
            disabled={!renameDialog.newName.trim() || renameDialog.newName.trim() === renameDialog.file?.name}
          >
            Rename
          </Button>
        </DialogActions>
      </Dialog>

      {/* Delete Dialog */}
      <Dialog open={deleteDialog.open} onClose={() => setDeleteDialog({ open: false, files: [] })} maxWidth="xs" fullWidth>
        <DialogTitle>
          {deleteDialog.files.length === 1
            ? `Delete ${deleteDialog.files[0].isDirectory ? "folder" : "file"}?`
            : `Delete ${deleteDialog.files.length} items?`}
        </DialogTitle>
        <DialogContent>
          <Typography sx={{ overflowWrap: "anywhere" }}>
            {deleteDialog.files.length === 1 ? (
              <>
                <b>{deleteDialog.files[0].name}</b> will be deleted. This cannot be undone.
              </>
            ) : (
              "These will be deleted. This cannot be undone."
            )}
          </Typography>
          {deleteDialog.files.length > 1 ? (
            <Box component="ul" sx={{ mt: 1, mb: 0, pl: 2.5, fontSize: "0.875rem", color: MUTED }}>
              {deleteDialog.files.map((file) => (
                <li key={file.path || file.name}>{file.name}</li>
              ))}
            </Box>
          ) : null}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleteDialog({ open: false, files: [] })}>Cancel</Button>
          <Button onClick={handleDeleteSubmit} variant="contained" color="error">
            Delete
          </Button>
        </DialogActions>
      </Dialog>

      {/* New Folder Dialog */}
      <Dialog
        open={newFolderDialog.open}
        onClose={() => setNewFolderDialog({ open: false, folderName: "" })}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle>New folder in {folderName}</DialogTitle>
        <DialogContent>
          <TextField
            autoFocus
            margin="dense"
            label="Folder name"
            fullWidth
            variant="outlined"
            value={newFolderDialog.folderName}
            onChange={(e) => setNewFolderDialog({ ...newFolderDialog, folderName: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === "Enter" && newFolderDialog.folderName.trim()) handleCreateFolder();
            }}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setNewFolderDialog({ open: false, folderName: "" })}>Cancel</Button>
          <Button onClick={handleCreateFolder} variant="contained" disabled={loading || !newFolderDialog.folderName.trim()}>
            Create
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
};

export default FileBrowserComponent;
