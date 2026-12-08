import React, { useEffect, useRef } from "react";
import { Box, useMediaQuery } from "@mui/material";
import { useTheme } from "@mui/material/styles";
import { useTvHosted, useTvStatus } from "../../../utils/tv";
import { requestModuleOpen } from "../moduleFocus";
import { useMusic } from "./MusicSession";
import { MusicDock } from "./PlayerBar";

// Whether the TV's remote is docked at the bottom, where this would be.
const tvPlays = (tv) => (tv?.available && tv.kind ? (tv.kind === "music" ? "music" : "video") : "");

/**
 * MusicDockHost docks the small player at the bottom of the dashboard while
 * a song is on and no Music window shows it: the window was closed or
 * minimized, or on a phone another app is in front. While the TV plays, its
 * remote is there instead.
 */
export default function MusicDockHost() {
  const { player, unattended } = useMusic();
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down("sm"));
  const onTv = useTvStatus(tvPlays);
  const hosted = useTvHosted();
  const sectionRef = useRef(null);
  const visible = Boolean(player.on && player.song && unattended && !(onTv && !hosted[onTv]));

  // The dashboard and the windows leave room at the bottom for what is
  // docked there, so what is under it can be scrolled clear.
  useEffect(() => {
    const root = document.documentElement;
    const node = sectionRef.current;
    if (!visible || !node) return undefined;
    const measure = () => root.style.setProperty("--tv-remote-height", `${Math.ceil(node.getBoundingClientRect().height)}px`);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => {
      observer.disconnect();
      root.style.removeProperty("--tv-remote-height");
    };
  }, [visible]);

  if (!visible) return null;
  return (
    <Box
      component="section"
      aria-label="Music player"
      ref={sectionRef}
      sx={{
        position: "fixed",
        left: 0,
        right: 0,
        // On a phone the tabs are along the bottom, and this sits on them.
        bottom: "var(--app-tabbar-height, 0px)",
        // Above the windows and a dialog (1300), below a message (1400).
        zIndex: 1350,
        boxSizing: "border-box",
        // Only the player itself takes clicks. Around it, what is under it does.
        pointerEvents: "none",
        px: phone ? 0 : 2,
        pb: phone ? 0 : "calc(12px + env(safe-area-inset-bottom, 0px))",
      }}
    >
      <MusicDock player={player} phone={phone} onOpen={() => requestModuleOpen({ type: "musicPlayer" })} />
    </Box>
  );
}
