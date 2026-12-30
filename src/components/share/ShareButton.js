import React from "react";
import IosShareRoundedIcon from "@mui/icons-material/IosShareRounded";
import { coverUrl } from "../../utils/musicLibrary";
import { askToShare, positionOf } from "../../utils/shares";
import { dotted, isEpisode, libraryTitle, posterArt, shortCode } from "../modules/movie/libraryModel";
import { PlayerButton } from "../player/PlayerControls";

/**
 * shareVideo asks how to share a video. A link can start at the second it
 * plays at right now, which the dialog asks for when that is picked: `at`
 * answers with it, for a player that knows. Without one it is where the
 * video is playing, if it is, and else where it was left.
 */
export const shareVideo = (file, at) =>
  askToShare({
    kind: "video",
    path: file.path,
    title: dotted(libraryTitle(file), isEpisode(file) && shortCode(file)),
    picture: posterArt(file),
    convert: Boolean(file.convert),
    at: at || (() => positionOf("video", file.path) ?? (Number(file.resume) || 0)),
    duration: Number(file.duration) || 0,
  });

/** shareSong asks how to share a song, as shareVideo does. A song that is not playing starts at its beginning. */
export const shareSong = (song, at) =>
  askToShare({
    kind: "song",
    path: song.path,
    title: song.title,
    picture: coverUrl(song.cover, true),
    at: at || (() => positionOf("song", song.path) ?? 0),
    duration: (Number(song.durationMs) || 0) / 1000,
  });

/** ShareButton is the one in a player. */
export default function ShareButton(props) {
  return (
    <PlayerButton label="Share" {...props}>
      <IosShareRoundedIcon />
    </PlayerButton>
  );
}
