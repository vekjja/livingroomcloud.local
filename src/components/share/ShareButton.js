import React from "react";
import IosShareRoundedIcon from "@mui/icons-material/IosShareRounded";
import { coverUrl } from "../../utils/musicLibrary";
import { askToShare } from "../../utils/shares";
import { dotted, isEpisode, libraryTitle, posterArt, shortCode } from "../modules/movie/libraryModel";
import { PlayerButton } from "../player/PlayerControls";

/** shareVideo asks how to share a video from the library. */
export const shareVideo = (file) =>
  askToShare({ kind: "video", path: file.path, title: dotted(libraryTitle(file), isEpisode(file) && shortCode(file)), picture: posterArt(file), convert: Boolean(file.convert) });

/** shareSong asks how to share a song from the library. */
export const shareSong = (song) => askToShare({ kind: "song", path: song.path, title: song.title, picture: coverUrl(song.cover, true) });

/** ShareButton is the one in a player. */
export default function ShareButton(props) {
  return (
    <PlayerButton label="Share" {...props}>
      <IosShareRoundedIcon />
    </PlayerButton>
  );
}
