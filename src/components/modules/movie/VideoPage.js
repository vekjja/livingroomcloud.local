import React, { useState } from "react";
import { Box, Button, ButtonBase, IconButton, Typography } from "@mui/material";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import { bytesToHumanReadable } from "../../../utils/format";
import { notify } from "../../../utils/notify";
import { inLine, liveVideos, pickVideo, shownRating } from "../../../utils/videoLibrary";
import { CopyButton, labelSx, pillSx } from "../../common/controls";
import { shareVideo } from "../../share/ShareButton";
import { MUTED } from "../../../theme/colors";
import { MoreLikeThis } from "./SuggestionRows";
import { BackButton, TitleHero, plotSx } from "./TitlePage";
import {
  dotted,
  episodeNumber,
  isEpisode,
  isSpecial,
  libraryTitle,
  lineLabel,
  posterArt,
  remainingLabel,
  runtimeLabel,
  seasonName,
  stillArt,
  watchedShare,
} from "./libraryModel";
import { useVideoTracks } from "./useVideoTracks";
import { DeleteVideoDialog } from "./VideoDialogs";

// By its width, as a film in a wide shape has fewer lines than its name says.
const SHARPNESS = [
  [3400, "4K"],
  [2400, "1440p"],
  [1700, "1080p"],
  [1200, "720p"],
];

function pictureLabel(video) {
  const width = Number(video?.width) || 0;
  if (!width) return "";
  return SHARPNESS.find(([least]) => width >= least)?.[1] || "Standard definition";
}

// The first few, and how many more there are. Two tracks with one name are
// the same language twice.
function trackNames(tracks, none) {
  const names = [...new Set(tracks.map((track) => track.label))];
  if (!names.length) return none;
  return names.length > 4 ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more` : names.join(", ");
}

function playsOn(file, canConvert) {
  if (inLine(file)) return `The TV and most browsers. ${lineLabel(file)}.`;
  if (file.original) return "The TV gets the original, browsers get the MP4";
  if (file.convert) return `The TV and most browsers.${canConvert ? " Convert it for the rest." : ""}`;
  return "The TV and every browser";
}

const day = (at) => (at ? new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" }) : "");

// The top of an episode's page has a still from it, and says which show it is
// of. A movie's has its poster.
function heading(file, onShow) {
  const length = runtimeLabel(file);
  const about = { rating: shownRating(file), genre: String(file.genre || "").trim(), imdbId: file.imdbId };
  const title = libraryTitle(file);
  if (!isEpisode(file)) return { about: { ...about, title, art: posterArt(file) }, facts: dotted(file.year, length) };
  const number = episodeNumber(file);
  return {
    about: { ...about, title: file.episodeTitle || number, art: stillArt(file) },
    facts: dotted(seasonName(file.season), file.episodeTitle && !isSpecial(file) && number, length),
    wide: true,
    over: (
      <ButtonBase
        onClick={() => onShow(file)}
        sx={{ mb: 0.5, borderRadius: "6px", textAlign: "left", fontSize: "0.875rem", fontWeight: 700, color: "primary.main", "&:hover": { textDecoration: "underline" } }}
      >
        {title}
      </ButtonBase>
    ),
  };
}

/**
 * The page of one movie or one episode: what it is about, and what there is
 * to know about the file.
 * @param {Object} props
 * @param {Object} props.file
 * @param {string} props.backLabel
 * @param {() => void} props.onBack
 * @param {(file: Object) => void} props.onPlay
 * @param {(file: Object) => void} props.onShow - Opens the show an episode is of.
 * @param {Object} props.library - From groupLibrary.
 * @param {(item: Object) => void} props.onOpen - Opens another movie or show.
 * @param {(file: Object) => void} [props.onEdit] - For an admin.
 * @param {(from: string[], to: string) => void} [props.onFollow] - Moves the page to another copy of the video.
 */
// The folder a copy is in, as its path has it.
const folderOf = (path) => String(path || "").replace(/\/[^/]*$/, "") || "/";

// What a copy is good for, in a few words.
const copyNote = (copy) =>
  [copy.size ? bytesToHumanReadable(copy.size) : "", copy.convert ? "needs converting for a browser" : "plays everywhere"].filter(Boolean).join(" · ");

const copyButtonSx = { ...pillSx, px: 1.5, flex: "none", borderColor: "rgba(255, 255, 255, 0.25)", color: "text.primary" };

/**
 * The copies of a video the library has more than once: the one you watch,
 * and the spare ones, each with where it is. An admin picks which one to
 * watch, and can delete any of them.
 */
function Copies({ file, onPick, onDelete }) {
  // The copy being switched to, until the library has it.
  const [picking, setPicking] = useState("");
  const rows = [{ ...file, playing: true }, ...file.copies];
  const pick = async (copy) => {
    setPicking(copy.path);
    await onPick(copy);
    setPicking("");
  };
  return (
    <Box sx={{ mt: 2.5, px: 0.5 }}>
      <Typography component="h3" sx={labelSx}>{`${rows.length} copies of this one`}</Typography>
      <Typography sx={{ mt: 0.25, mb: 1, fontSize: "0.8125rem", color: MUTED }}>
        You have it more than once, so the library shows it once. Pick the copy you want to watch, and delete any you don't need.
      </Typography>
      <Box sx={{ borderRadius: 2, border: "1px solid rgba(255,255,255,0.08)", "& > * + *": { borderTop: "1px solid rgba(255,255,255,0.08)" } }}>
        {rows.map((copy) => (
          <Box key={copy.path} sx={{ display: "flex", alignItems: "center", gap: 1, px: 1.5, py: 1, minHeight: 48 }}>
            <Box sx={{ minWidth: 0, flex: "1 1 auto" }}>
              <Typography sx={{ fontSize: "0.8125rem", overflowWrap: "anywhere" }}>{folderOf(copy.path)}</Typography>
              <Typography sx={{ fontSize: "0.75rem", color: copy.playing ? "primary.main" : MUTED }}>
                {copy.playing ? `The one you watch · ${copyNote(copy)}` : copyNote(copy)}
              </Typography>
            </Box>
            {copy.playing ? null : (
              <Button size="small" variant="outlined" disabled={Boolean(picking)} onClick={() => pick(copy)} sx={copyButtonSx}>
                {picking === copy.path ? "Switching…" : "Watch this one"}
              </Button>
            )}
            <IconButton
              size="small"
              disabled={Boolean(picking)}
              aria-label={`Delete the copy in ${folderOf(copy.path)}`}
              title={copy.playing ? "Delete this copy, and watch another" : "Delete this spare copy"}
              onClick={() => onDelete(copy)}
            >
              <DeleteOutlineIcon fontSize="small" />
            </IconButton>
          </Box>
        ))}
      </Box>
    </Box>
  );
}

export default function VideoPage({ file, backLabel, onBack, onPlay, onShow, library, onOpen, onEdit, onFollow }) {
  const tracks = useVideoTracks(file.path);
  // The copy that is to be deleted, once asked.
  const [doomed, setDoomed] = useState(null);
  const share = watchedShare(file);
  const left = remainingLabel(file);
  // Until the file has been looked into, its three lines hold their place.
  const known = (value) => (tracks ? value(tracks) : "…");
  const details = [
    ["Picture", known(({ video }) => pictureLabel(video))],
    ["Sound", known(({ audios }) => trackNames(audios, "None"))],
    ["Subtitles", known(({ subs }) => trackNames(subs, "None"))],
    ["Size", file.size ? bytesToHumanReadable(file.size) : ""],
    ["Stored on", file.folder ? "One of your own folders" : file.onDrive ? "A USB drive" : "This device"],
    ["Copies", file.copies?.length ? `${file.copies.length + 1}, and this is the one you watch` : ""],
    ["Last watched", day(file.watchedAt)],
    ["Plays on", playsOn(file, Boolean(onEdit))],
  ].filter(([, value]) => value);

  // The page goes along to the copy that is picked, which takes the place
  // of this one in the library.
  const group = [file.path, ...(file.copies || []).map((copy) => copy.path)];
  const pick = async (copy) => {
    try {
      await pickVideo(copy.path);
      onFollow?.(group, copy.path);
      await liveVideos.refresh().catch(() => {});
    } catch (err) {
      notify(err.message, { severity: "error", title: libraryTitle(file) });
    }
  };

  return (
    <>
      <BackButton label={backLabel} title={file.episodeTitle || libraryTitle(file)} onClick={onBack} />
      <TitleHero
        {...heading(file, onShow)}
        watched={file.watched && !share}
        file={file}
        playLabel={left ? "Resume" : "Play"}
        onPlay={onPlay}
        onShare={onEdit ? () => shareVideo(file) : undefined}
        onMenu={onEdit ? () => onEdit(file) : undefined}
      >
        {left ? (
          <Box sx={{ mt: 1.5, maxWidth: 320 }}>
            {share ? (
              <Box sx={{ height: 4, borderRadius: 2, overflow: "hidden", bgcolor: "rgba(255, 255, 255, 0.25)" }}>
                <Box style={{ width: `${share * 100}%` }} sx={{ height: "100%", bgcolor: "primary.main" }} />
              </Box>
            ) : null}
            <Typography sx={{ mt: 0.5, fontSize: "0.75rem", color: "rgba(255, 255, 255, 0.75)" }}>{left}</Typography>
          </Box>
        ) : null}
      </TitleHero>

      <Typography sx={{ ...plotSx, color: file.plot ? "text.primary" : MUTED }}>
        {file.plot || "Nobody has told us what this one is about yet."}
      </Typography>

      <Box
        component="dl"
        sx={{
          m: 0,
          px: 0.5,
          pb: 1,
          display: "grid",
          gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))",
          columnGap: 3,
          rowGap: 2,
          "& dt": labelSx,
          "& dd": { m: 0, mt: 0.25, fontSize: "0.875rem", lineHeight: 1.45, overflowWrap: "anywhere" },
        }}
      >
        {details.map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
        {onEdit ? (
          <Box sx={{ gridColumn: "1 / -1" }}>
            <dt>File</dt>
            <Box component="dd" sx={{ display: "flex", alignItems: "center", gap: 0.5, color: MUTED }}>
              {file.path}
              <CopyButton text={file.path} label="Copy the file's path" />
            </Box>
          </Box>
        ) : null}
      </Box>
      {/* Where each copy is, is for an admin, as the path of the file is. */}
      {onEdit && file.copies?.length ? <Copies file={file} onPick={pick} onDelete={setDoomed} /> : null}
      {doomed ? (
        <DeleteVideoDialog
          target={doomed.playing ? file : { ...file, path: doomed.path, copies: undefined, copyOf: file.path }}
          onClose={() => setDoomed(null)}
          // The page stays, with the copy that is listed next.
          onDeleted={doomed.playing ? () => onFollow?.(group, file.copies[0].path) : undefined}
        />
      ) : null}
      {/* What is like an episode is like its show, whose page has it. */}
      {isEpisode(file) ? null : (
        <Box sx={{ mt: 3 }}>
          <MoreLikeThis about={{ kind: "movie", title: libraryTitle(file), year: file.year || 0, imdb: file.imdbId || "" }} library={library} onOpen={onOpen} onPlay={onPlay} />
        </Box>
      )}
    </>
  );
}
