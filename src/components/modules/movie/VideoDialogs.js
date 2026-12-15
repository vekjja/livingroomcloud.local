import React, { useState } from "react";
import { Box, Button, Switch, TextField } from "@mui/material";
import AutorenewRoundedIcon from "@mui/icons-material/AutorenewRounded";
import CheckRoundedIcon from "@mui/icons-material/CheckRounded";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import DriveFileMoveRoundedIcon from "@mui/icons-material/DriveFileMoveRounded";
import EditRoundedIcon from "@mui/icons-material/EditRounded";
import MovieOutlinedIcon from "@mui/icons-material/MovieOutlined";
import TravelExploreRoundedIcon from "@mui/icons-material/TravelExploreRounded";
import TvRoundedIcon from "@mui/icons-material/TvRounded";
import VolumeUpRoundedIcon from "@mui/icons-material/VolumeUpRounded";
import { plural } from "../../../utils/format";
import { notify } from "../../../utils/notify";
import {
  changesSentence,
  convertVideo,
  convertVideoGroup,
  deleteVideo,
  deleteVideoGroup,
  inLine,
  keepsOriginal,
  liveVideos,
  refreshVideoMetadata,
  rememberKeepOriginal,
  renameVideo,
  renameVideoGroup,
  switchVideoAudio,
} from "../../../utils/videoLibrary";
import { pillSx } from "../../common/controls";
import Prompt from "../../common/Prompt";
import { SettingsRow, SettingsSection } from "../../deviceSettings/settingsUi";
import { requestModuleOpen } from "../moduleFocus";
import { dotted, isEpisode, libraryTitle, lineLabel, posterArt, runtimeLabel, shortCode } from "./libraryModel";
import { useVideoTracks } from "./useVideoTracks";

// These are about one video from the library, or about a group of them:
// { scope: "show" or "season", title, year, season }.

// useWork runs one piece of work on the device at a time. `busy` names it,
// and `error` says what went wrong with the last one. The library is read
// again before the dialog closes, so that it already shows what was done.
function useWork(onClose) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const run = async (name, work) => {
    if (busy) return;
    setBusy(name);
    setError("");
    try {
      await work();
      await liveVideos.refresh().catch(() => {});
      onClose();
    } catch (err) {
      console.error(`🎬 Could not finish (${name}):`, err);
      setError(err.message);
      setBusy("");
    }
  };
  return { busy, error, run };
}

const groupName = ({ scope, title, season }) => (scope === "season" ? `${title}, season ${season}` : title);

const rowButtonSx = { ...pillSx, px: 1.75, borderColor: "rgba(255, 255, 255, 0.25)", color: "text.primary" };

const showConversions = { label: "Show", onClick: () => requestModuleOpen({ type: "videoConversions" }) };

// Whether a conversion keeps the original beside the MP4, for the TV.
function KeepOriginalRow({ label, keep, onChange, disabled }) {
  return (
    <SettingsRow
      icon={<TvRoundedIcon />}
      label={label}
      detail="For the TV, with the sound it came with. Takes more space."
      onClick={disabled ? undefined : () => onChange(!keep)}
    >
      <Switch
        checked={keep}
        disabled={disabled}
        onClick={(event) => event.stopPropagation()}
        onChange={(event) => onChange(event.target.checked)}
        inputProps={{ "aria-label": label }}
      />
    </SettingsRow>
  );
}

/**
 * The dialog for a video: its name and year, its sound, and converting or
 * deleting it. For a show or a season it only renames.
 * @param {Object} props
 * @param {Object} props.target
 * @param {() => void} props.onClose
 * @param {() => void} props.onDelete - Delete was pressed. It is asked again first.
 * @param {() => void} [props.onMove] - Asks which drive it goes to. Without a
 *   drive, or when it is on one, there is none.
 * @param {(to: {title?: string, path?: string}) => void} props.onMoved - The
 *   new name of a show, or where a video is now that it has another name.
 */
export function EditVideoDialog({ target, onClose, onDelete, onMove, onMoved }) {
  const group = Boolean(target.scope);
  const [name, setName] = useState(() => libraryTitle(target));
  const [year, setYear] = useState(target.year ? String(target.year) : "");
  const [keep, setKeep] = useState(keepsOriginal);
  // A video with one sound track has nothing to choose. One that has not been
  // converted has nothing that could be changed in place.
  const tracks = useVideoTracks(group || target.convert ? "" : target.path);
  const sounds = tracks?.audios.length > 1 ? tracks.audios : [];
  const { busy, error, run } = useWork(onClose);
  const working = Boolean(busy);
  // The device is at work on the file, under the name it has.
  const waiting = inLine(target);
  const still = working || waiting;
  const named = name.trim();

  const rename = () =>
    run("name", async () => {
      if (!group) {
        onMoved({ path: await renameVideo(target.path, named, Number(year) || 0) });
        return;
      }
      await renameVideoGroup(target.title, target.season, named, Number(year) || 0);
      if (target.scope === "show") onMoved({ title: named });
    });

  const lookUp = () =>
    run("metadata", async () => onMoved({ path: await refreshVideoMetadata(target.path, named, Number(year) || 0) }));

  // The Conversions window shows how it goes.
  const convert = () =>
    run("convert", async () => {
      rememberKeepOriginal(keep);
      await convertVideo(target.path, keep);
      notify(`${dotted(libraryTitle(target), shortCode(target))} is in line. It stays in the library while it waits.`, { title: "Converting", action: showConversions });
    });

  const about = group
    ? { icon: EditRoundedIcon, title: `Rename ${target.scope}`, detail: `${groupName(target)}. Every episode in it gets the new name.` }
    : {
        icon: MovieOutlinedIcon,
        picture: posterArt(target),
        title: isEpisode(target) ? target.episodeTitle || shortCode(target) : libraryTitle(target),
        detail: isEpisode(target)
          ? dotted(libraryTitle(target), shortCode(target), runtimeLabel(target))
          : dotted("Movie", target.year, runtimeLabel(target)),
      };

  return (
    <Prompt
      {...about}
      width={group ? 420 : 480}
      onClose={onClose}
      go="Save name"
      going="Saving"
      onGo={rename}
      busy={working}
      working={busy === "name"}
      ready={Boolean(named) && !waiting}
      error={error}
      aside={
        group ? null : (
          <Button color="error" startIcon={<DeleteOutlineIcon />} disabled={working} onClick={onDelete} sx={{ ...pillSx, px: 1.5, height: { xs: 44, sm: 36 } }}>
            Delete
          </Button>
        )
      }
    >
      <Box sx={{ display: "flex", gap: 1.25 }}>
        <TextField
          autoFocus={group}
          fullWidth
          size="small"
          label={!group && isEpisode(target) ? "Show" : "Name"}
          value={name}
          onChange={(event) => setName(event.target.value)}
          disabled={still}
        />
        <TextField
          size="small"
          label="Year"
          value={year}
          onChange={(event) => setYear(event.target.value.replace(/\D/g, "").slice(0, 4))}
          disabled={still}
          inputProps={{ inputMode: "numeric" }}
          sx={{ flex: "0 0 84px" }}
        />
      </Box>
      {group ? null : (
        <Box sx={{ mt: 2, "& > :last-child": { mb: 0 } }}>
          <SettingsSection>
            {waiting ? (
              <SettingsRow
                icon={<AutorenewRoundedIcon />}
                label={lineLabel(target)}
                detail="It stays in the library meanwhile. You can change its name again once this is done."
              />
            ) : (
              <SettingsRow icon={<TravelExploreRoundedIcon />} label="Poster, plot and rating" detail="Looks it up again by the name and year above.">
                <Button size="small" variant="outlined" onClick={lookUp} disabled={working || !named} sx={rowButtonSx}>
                  {busy === "metadata" ? "Looking" : "Look up"}
                </Button>
              </SettingsRow>
            )}
            {onMove && !waiting ? (
              <SettingsRow icon={<DriveFileMoveRoundedIcon />} label="Stored on this device" detail="Short on space? It can live on a USB drive.">
                <Button size="small" variant="outlined" onClick={onMove} disabled={working} sx={rowButtonSx}>
                  Move
                </Button>
              </SettingsRow>
            ) : null}
            {target.original ? (
              <SettingsRow icon={<TvRoundedIcon />} label="Two copies, one video" detail="Browsers get the MP4 and the TV gets the original." />
            ) : null}
          </SettingsSection>
          {target.convert && !waiting ? (
            <SettingsSection title="Watching in a browser">
              <SettingsRow
                icon={<AutorenewRoundedIcon />}
                label="Convert for browsers"
                detail={
                  target.changes?.length
                    ? `Your TV can play this one as is. Browsers may need a quick touch-up: ${changesSentence(target.changes)}.`
                    : "Your TV can play this one as is. Browsers may need it converted first."
                }
              >
                <Button size="small" variant="outlined" onClick={convert} disabled={working} sx={rowButtonSx}>
                  {busy === "convert" ? "Asking" : "Convert"}
                </Button>
              </SettingsRow>
              <KeepOriginalRow label="Keep the original too" keep={keep} onChange={setKeep} disabled={working} />
            </SettingsSection>
          ) : null}
          {sounds.length ? (
            <SettingsSection title="Sound" description="The one it starts with.">
              {sounds.map((track) => {
                const on = track.index === 0;
                return (
                  <SettingsRow
                    key={track.index}
                    icon={<VolumeUpRoundedIcon />}
                    label={track.label}
                    selected={on}
                    onClick={on || working ? undefined : () => run("audio", () => switchVideoAudio(target.path, track.index))}
                  >
                    {on ? <CheckRoundedIcon aria-label="In use" sx={{ fontSize: 20, color: "primary.main" }} /> : null}
                  </SettingsRow>
                );
              })}
            </SettingsSection>
          ) : null}
        </Box>
      )}
    </Prompt>
  );
}

/**
 * ConvertGroupDialog asks before the episodes of a season, or of a whole show,
 * are queued to be converted.
 * @param {Object} props
 * @param {Object} props.target
 * @param {number} props.count - How many of them need it.
 * @param {() => void} props.onClose
 */
export function ConvertGroupDialog({ target, count, onClose }) {
  const [keep, setKeep] = useState(keepsOriginal);
  const { busy, error, run } = useWork(onClose);

  const convert = () =>
    run("convert", async () => {
      rememberKeepOriginal(keep);
      const { queued, failed } = await convertVideoGroup(target.title, target.season, keep);
      if (!queued) {
        notify("These episodes already play in every browser, or are in line already.", { title: groupName(target) });
        return;
      }
      const left = failed ? ` ${plural(failed, "other")} couldn't be added.` : "";
      notify(`${plural(queued, "episode")} of ${groupName(target)} ${queued === 1 ? "is" : "are"} in line.${left}`, {
        title: "Converting",
        severity: failed ? "warning" : "info",
        action: showConversions,
      });
    });

  return (
    <Prompt
      icon={AutorenewRoundedIcon}
      title={target.scope === "season" ? `Convert season ${target.season}?` : "Convert every season?"}
      detail={`Makes ${plural(count, "episode")} of ${target.title} play in any browser. They take turns, first episode first, and stay in the library while they wait.`}
      onClose={onClose}
      go={`Convert ${plural(count, "episode")}`}
      going="Lining them up"
      onGo={convert}
      busy={Boolean(busy)}
      error={error}
    >
      <Box sx={{ "& > *": { mb: 0 } }}>
        <SettingsSection>
          <KeepOriginalRow label="Keep the originals too" keep={keep} onChange={setKeep} disabled={Boolean(busy)} />
        </SettingsSection>
      </Box>
    </Prompt>
  );
}

/**
 * DeleteVideoDialog asks before a video, a season or a whole show is deleted.
 * onDeleted is told once it is gone, before the library is read again.
 */
export function DeleteVideoDialog({ target, onClose, onDeleted }) {
  const { scope, season } = target;
  const { busy, error, run } = useWork(onClose);
  const title = libraryTitle(target);
  const episode = !scope && isEpisode(target);
  const words = {
    show: [`Delete all of ${title}?`, "Every season goes: the videos, and what the library knows about them. This can't be undone."],
    season: [`Delete season ${season}?`, `Every episode in season ${season} of ${title} goes, files and all. This can't be undone.`],
  }[scope] ||
    (target.copyOf
      ? ["Delete this spare copy?", `This copy of ${title} goes, file and all. The one you watch stays right where it is. This can't be undone.`]
      : [
          episode ? `Delete ${dotted(shortCode(target), target.episodeTitle)}?` : `Delete ${title}?`,
          `${episode ? `This episode of ${title}` : "The video"} goes, file and all. This can't be undone.${
            target.copies?.length ? " You have another copy of it, which stays in your library." : ""
          }`,
        ]);
  return (
    <Prompt
      danger
      icon={DeleteOutlineIcon}
      title={words[0]}
      detail={words[1]}
      onClose={onClose}
      cancel="Keep it"
      go="Delete"
      going="Deleting"
      onGo={() =>
        run("delete", async () => {
          await (scope ? deleteVideoGroup(title, season) : deleteVideo(target.path));
          onDeleted?.();
        })
      }
      busy={Boolean(busy)}
      error={error}
    />
  );
}
