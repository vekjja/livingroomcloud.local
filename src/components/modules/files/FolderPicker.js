import React from "react";
import FolderOpenOutlinedIcon from "@mui/icons-material/FolderOpenOutlined";
import SettingsModal from "../../common/SettingsModal";
import FileBrowser from "./FileBrowser";

/**
 * FolderPicker is the file browser in a dialog, to pick a folder on the device.
 * @param {Object} props
 * @param {string} props.title
 * @param {string} [props.startPath] - The folder it opens at.
 * @param {string} [props.pickVerb] - What the button says before the folder's name. "Use" unless given.
 * @param {(folder: {path: string, name: string}) => void} props.onPick
 * @param {() => void} props.onClose
 */
export default function FolderPicker({ title, startPath, pickVerb, onPick, onClose }) {
  return (
    <SettingsModal
      title={title}
      icon={FolderOpenOutlinedIcon}
      zIndex={1500}
      onClose={onClose}
      paperSx={{ width: 620, maxWidth: "95vw", height: "78vh" }}
      contentSx={{ overflow: "hidden", p: 1.5, pt: 0.5 }}
    >
      <FileBrowser deviceOnline startPath={startPath} pickVerb={pickVerb} onCancelPick={onClose} onPickFolder={onPick} />
    </SettingsModal>
  );
}
