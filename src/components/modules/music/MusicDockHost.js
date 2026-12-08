import React from "react";
import { useMediaQuery } from "@mui/material";
import { useTheme } from "@mui/material/styles";
import { useDocked } from "../../player/useDocked";
import { requestModuleOpen } from "../moduleFocus";
import { useMusic } from "./MusicSession";
import { MusicMini } from "./PlayerBar";

/**
 * MusicDockHost shows the small player while a song is on and no Music window
 * shows it: the window was closed or minimized, or on a phone another app is
 * in front. While the TV plays, its remote is there instead.
 */
export default function MusicDockHost() {
  const { player, unattended } = useMusic();
  const phone = useMediaQuery(useTheme().breakpoints.down("sm"));
  if (!useDocked("music", Boolean(player.on && player.song && unattended))) return null;
  return <MusicMini player={player} phone={phone} onOpen={() => requestModuleOpen({ type: "musicPlayer" })} />;
}
