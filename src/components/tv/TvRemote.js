/**
 * The remote for the TV: the screen plugged into the device. While a video
 * or music plays there, every phone has it at the bottom and every computer
 * as a mini player over the windows, as long as the dashboard is open, so
 * anyone in the room can pause, skip, or stop. With nothing on the TV it is
 * not there.
 *
 * The players and this remote are one. A player in view shows the same
 * controls itself: the video player card for a video, and the music player,
 * through TvNowPlaying, for music. The remote stays away while one does, and
 * comes back when that player is minimized, closed, or under a window.
 */

import React, { useState } from "react";
import { Box, useMediaQuery } from "@mui/material";
import { useTheme } from "@mui/material/styles";
import ExpandLessRoundedIcon from "@mui/icons-material/ExpandLessRounded";
import ExpandMoreRoundedIcon from "@mui/icons-material/ExpandMoreRounded";
import SkipNextRoundedIcon from "@mui/icons-material/SkipNextRounded";
import TvRoundedIcon from "@mui/icons-material/TvRounded";
import { ArtTile } from "../modules/music/musicUi";
import { requestModuleOpen } from "../modules/moduleFocus";
import FloatingPlayer from "../player/FloatingPlayer";
import MiniPlayer, { PlayedLine, PlayerDock } from "../player/MiniPlayer";
import { PlayButton, PlayerButton } from "../player/PlayerControls";
import { remoteOut, tvPress, useTvHosted, useTvStatus } from "../../utils/tv";
import { useTvMedia } from "./tvMedia";
import { useTvPlayer } from "./useTvPlayer";

export default function TvRemote() {
  const status = useTvStatus();
  const shown = useTvMedia(status);
  const hosted = useTvHosted();
  const phone = useMediaQuery(useTheme().breakpoints.down("sm"));
  if (!shown || hosted[status.kind === "music" ? "music" : "video"]) return null;
  if (!phone) return <FloatingRemote status={status} shown={shown} />;
  return (
    <PlayerDock label="TV remote">
      <RemoteCard status={status} shown={shown} look="phone" />
    </PlayerDock>
  );
}

// "On the TV · S1 E3".
const OnTv = ({ detail }) => (
  <Box component="span" sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>
    <TvRoundedIcon sx={{ fontSize: 14, color: "primary.main" }} />
    <Box component="span" sx={{ overflow: "hidden", textOverflow: "ellipsis" }}>
      {["On the TV", detail].filter(Boolean).join(" · ")}
    </Box>
  </Box>
);

// The remote on a computer. The picture is on the TV, so this has the poster
// when it is made tall enough.
function FloatingRemote({ status, shown }) {
  const tv = useTvPlayer(status);
  const music = status.kind === "music";
  return (
    <>
      <FloatingPlayer
        kind="tv"
        label="TV remote"
        card={{ title: shown.title, subtitle: ["On the TV", shown.detail].filter(Boolean).join(" · "), art: shown.art, progress: () => tv.share }}
        onOut={remoteOut.set}
        title={shown.title}
        subtitle={<OnTv detail={shown.detail} />}
        openLabel={music ? "Open Music" : "Open the video player"}
        onOpen={() => requestModuleOpen({ type: music ? "musicPlayer" : "moviePlayer" })}
        art={<Picture shown={shown} music={music} />}
        picture={
          shown.art ? (
            <Box component="img" alt="" src={shown.art} sx={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "contain" }} />
          ) : (
            <Box sx={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", color: "primary.main", bgcolor: "rgba(255, 255, 255, 0.05)" }}>
              <TvRoundedIcon sx={{ fontSize: 56 }} />
            </Box>
          )
        }
        stop={tv.stop}
        timeline={tv.timeline()}
        transport={tv.transport()}
        left={
          <>
            {tv.audio}
            {tv.subtitles}
            {tv.resolution}
          </>
        }
        right={tv.volume}
      />
      {tv.menus}
    </>
  );
}

/**
 * TvNowPlaying is the TV's controls inside a player, in place of its own
 * while the TV plays what that player plays. It always shows everything.
 */
export function TvNowPlaying() {
  const status = useTvStatus();
  const shown = useTvMedia(status);
  if (!shown) return null;
  return (
    <Box sx={{ containerType: "inline-size", flex: "0 0 auto" }}>
      <RemoteCard status={status} shown={shown} look="embedded" />
    </Box>
  );
}

function Picture({ shown, music }) {
  if (shown.art) {
    return (
      <Box
        component="img"
        alt=""
        src={shown.art}
        sx={{ width: music ? 44 : 34, height: music ? 44 : 48, objectFit: "cover", borderRadius: music ? "6px" : 1, flex: "0 0 auto", bgcolor: "#000" }}
      />
    );
  }
  if (shown.info) return <ArtTile info={shown.info} size={44} />;
  return (
    <Box
      sx={{
        width: 44,
        height: 44,
        flex: "0 0 auto",
        borderRadius: 1.25,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        bgcolor: "rgba(255,255,255,0.08)",
        color: "primary.main",
      }}
    >
      <TvRoundedIcon />
    </Box>
  );
}

function RemoteCard({ status, shown, look }) {
  const [expanded, setExpanded] = useState(false);
  const embedded = look === "embedded";
  const open = embedded || expanded;
  const tv = useTvPlayer(status);
  const music = status.kind === "music";
  const several = status.count > 1;

  return (
    <>
      <MiniPlayer
        look={look}
        line={open ? null : <PlayedLine share={tv.share} />}
        art={<Picture shown={shown} music={music} />}
        title={shown.title}
        subtitle={<OnTv detail={shown.detail} />}
        above={
          open ? (
            <Box sx={{ display: "flex", flexDirection: "column", gap: 1, px: 2, pt: 1.5 }}>
              {tv.timeline({ under: true })}
              {tv.transport({ large: true })}
              <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                {tv.volume}
                <Box sx={{ display: "flex" }}>
                  {tv.audio}
                  {tv.subtitles}
                  {tv.resolution}
                </Box>
              </Box>
            </Box>
          ) : null
        }
      >
        {open ? null : (
          <>
            <PlayButton playing={!status.paused} onClick={() => tvPress("toggle")} disabled={status.loading} />
            {several ? (
              <PlayerButton label="Next" size={38} onClick={() => tvPress("next")}>
                <SkipNextRoundedIcon />
              </PlayerButton>
            ) : null}
          </>
        )}
        {tv.stop}
        {embedded ? null : (
          <PlayerButton label={open ? "Fewer controls" : "More controls"} onClick={() => setExpanded((on) => !on)}>
            {open ? <ExpandMoreRoundedIcon /> : <ExpandLessRoundedIcon />}
          </PlayerButton>
        )}
      </MiniPlayer>
      {tv.menus}
    </>
  );
}
