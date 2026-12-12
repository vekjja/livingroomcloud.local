/**
 * Your own folders, in Settings › Storage: folders on a drive that already
 * hold movies, shows or music. Their videos and songs join the libraries
 * right where they are. Nothing in them is moved, and taking one out of the
 * list only takes it out of the libraries.
 */

import React, { useState } from "react";
import { Box, Button, ButtonBase, IconButton, Typography } from "@mui/material";
import { alpha } from "@mui/material/styles";
import AddRoundedIcon from "@mui/icons-material/AddRounded";
import CloseRoundedIcon from "@mui/icons-material/CloseRounded";
import FolderSpecialRoundedIcon from "@mui/icons-material/FolderSpecialRounded";
import LibraryMusicRoundedIcon from "@mui/icons-material/LibraryMusicRounded";
import VideoLibraryRoundedIcon from "@mui/icons-material/VideoLibraryRounded";
import FolderPicker from "../modules/files/FolderPicker";
import Prompt from "../common/Prompt";
import { pillSx } from "../common/controls";
import { MUTED } from "../../theme/colors";
import { SettingsNote, SettingsRow, SettingsSection } from "./settingsUi";

const buttonSx = { ...pillSx, borderColor: "rgba(255,255,255,0.25)", color: "text.primary" };

const KINDS = [
  { id: "videos", label: "Movies & shows", detail: "Films and episodes", Icon: VideoLibraryRoundedIcon, videos: true, music: false },
  { id: "music", label: "Music", detail: "Songs and albums", Icon: LibraryMusicRoundedIcon, videos: false, music: true },
  { id: "both", label: "Both", detail: "A bit of everything", Icon: FolderSpecialRoundedIcon, videos: true, music: true },
];

function kindOf(folder) {
  return KINDS.find((kind) => kind.videos === Boolean(folder.videos) && kind.music === Boolean(folder.music)) || KINDS[2];
}

// A folder whose name sounds like music is probably music.
function guessKind(name) {
  return /music|songs|audio|albums|mp3|flac/i.test(name) ? "music" : "videos";
}

function counted(n, one) {
  return `${Number(n || 0).toLocaleString()} ${n === 1 ? one : `${one}s`}`;
}

// The drive a folder is on, from its path, for when it is unplugged.
function driveOf(path) {
  const parts = String(path || "").split("/").filter(Boolean);
  return parts[0] === "media" && parts[1] ? parts[1] : "Its drive";
}

function detailOf(folder) {
  if (!folder.there) return `${folder.disk || driveOf(folder.path)} isn't plugged in. Everything's back in your library when it is.`;
  const where = folder.home ? "This device" : folder.disk;
  let what;
  if (folder.videos && !folder.looked) what = "Having a look…";
  else
    what = [folder.videos ? counted(folder.videoCount, "video") : "", folder.music ? counted(folder.songCount, "song") : ""]
      .filter(Boolean)
      .join(" · ");
  return [where, what].filter(Boolean).join(" · ");
}

/**
 * @param {Object} props
 * @param {Array|undefined} props.folders - From the drives answer. Undefined until it is there.
 * @param {(patch: Object) => Promise<boolean>} props.onSave
 * @param {() => Promise} props.onChanged - Asks for the drives answer again.
 */
export default function YourFolders({ folders, onSave, onChanged }) {
  const [picking, setPicking] = useState(false);
  const [adding, setAdding] = useState(null);
  const [kind, setKind] = useState("videos");
  const [busy, setBusy] = useState(false);
  const list = folders || [];

  const save = async (next) => {
    setBusy(true);
    try {
      const saved = await onSave({ folders: next.map(({ path, videos, music }) => ({ path, videos, music })) });
      await onChanged().catch(() => {});
      return saved;
    } finally {
      setBusy(false);
    }
  };

  const add = async () => {
    const { videos, music } = KINDS.find((entry) => entry.id === kind);
    if (await save([...list, { path: adding.path, videos, music }])) setAdding(null);
  };

  const pickedKind = KINDS.find((entry) => entry.id === kind);

  return (
    <>
      <SettingsSection
        title="Your own folders"
        description="Got movies or music on a drive already? Add the folder and it joins your library right where it is. Nothing gets moved."
        action={
          <Button
            variant="outlined"
            size="small"
            startIcon={<AddRoundedIcon />}
            disabled={!folders || busy}
            onClick={() => setPicking(true)}
            sx={buttonSx}
          >
            Add a folder
          </Button>
        }
      >
        {list.map((folder) => {
          const { Icon } = kindOf(folder);
          return (
            <SettingsRow key={folder.path} icon={<Icon />} label={folder.name} detail={detailOf(folder)}>
              <IconButton
                size="small"
                disabled={busy}
                aria-label={`Take ${folder.name} out of your library`}
                title="Take it out of your library. The files stay where they are."
                onClick={() => save(list.filter((other) => other.path !== folder.path))}
              >
                <CloseRoundedIcon fontSize="small" />
              </IconButton>
            </SettingsRow>
          );
        })}
        {folders && list.length === 0 ? (
          <SettingsNote>Nothing added yet. Pick a folder on a drive and its movies, shows or music pop into your library.</SettingsNote>
        ) : null}
      </SettingsSection>

      {picking ? (
        <FolderPicker
          title="Add a folder to your library"
          pickVerb="Add"
          onClose={() => setPicking(false)}
          onPick={(folder) => {
            setPicking(false);
            setKind(guessKind(folder.name));
            setAdding(folder);
          }}
        />
      ) : null}

      <Prompt
        open={Boolean(adding)}
        icon={pickedKind.Icon}
        title={`What's in ${adding?.name || "it"}?`}
        detail="Pick what to look for. It stays right where it is, and nothing in it gets moved."
        go="Add it"
        going="Adding…"
        busy={busy}
        onGo={add}
        onClose={() => setAdding(null)}
      >
        <Box role="radiogroup" aria-label="What's in it" sx={{ display: "grid", gap: 1 }}>
          {KINDS.map((entry) => {
            const active = entry.id === kind;
            return (
              <ButtonBase
                key={entry.id}
                role="radio"
                aria-checked={active}
                disabled={busy}
                onClick={() => setKind(entry.id)}
                sx={(theme) => ({
                  justifyContent: "flex-start",
                  gap: 1.25,
                  p: 1.25,
                  borderRadius: 2,
                  textAlign: "left",
                  border: "1px solid",
                  borderColor: active ? "primary.main" : "rgba(255,255,255,0.1)",
                  bgcolor: active ? alpha(theme.palette.primary.main, 0.1) : "rgba(255,255,255,0.03)",
                  transition: "border-color 160ms ease, background-color 160ms ease",
                  "&:hover": { borderColor: active ? "primary.main" : "rgba(255,255,255,0.3)" },
                  "&:focus-visible": { outline: "2px solid", outlineColor: "primary.main", outlineOffset: 2 },
                })}
              >
                <entry.Icon sx={{ fontSize: 22, color: active ? "primary.main" : MUTED, flex: "0 0 auto" }} />
                <Box sx={{ minWidth: 0 }}>
                  <Typography noWrap sx={{ fontSize: "0.875rem", fontWeight: 700, lineHeight: 1.25 }}>
                    {entry.label}
                  </Typography>
                  <Typography noWrap sx={{ fontSize: "0.75rem", color: MUTED }}>
                    {entry.detail}
                  </Typography>
                </Box>
              </ButtonBase>
            );
          })}
        </Box>
      </Prompt>
    </>
  );
}
