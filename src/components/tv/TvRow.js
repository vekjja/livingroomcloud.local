// What the TV plays, as the row over a phone's tabs: its picture and name,
// play and the next one. The players draw it while another app is in view,
// and the remote does when no player is open.

import React from "react";
import { Box } from "@mui/material";
import SkipNextRoundedIcon from "@mui/icons-material/SkipNextRounded";
import CastConnectedRoundedIcon from "@mui/icons-material/CastConnectedRounded";
import TvRoundedIcon from "@mui/icons-material/TvRounded";
import MiniPlayer, { PlayedLine, PlayerDock } from "../player/MiniPlayer";
import { PlayButton, PlayerButton } from "../player/PlayerControls";
import { castName, whereOn } from "../../utils/cast";
import { tvPress, useTvStatus } from "../../utils/tv";

/**
 * OnTv is the second line of what the TV plays: "On the TV · S1 E3". While
 * a device of the network plays, it names that one.
 */
export function OnTv({ detail }) {
  const where = useTvStatus(whereOn);
  const Icon = useTvStatus(castName) ? CastConnectedRoundedIcon : TvRoundedIcon;
  return (
    <Box component="span" sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>
      <Icon sx={{ fontSize: 14, color: "primary.main" }} />
      <Box component="span" sx={{ overflow: "hidden", textOverflow: "ellipsis" }}>
        {[where, detail].filter(Boolean).join(" · ")}
      </Box>
    </Box>
  );
}

/**
 * TvRow is that row.
 * @param {Object} props
 * @param {Object} props.status - What useTvStatus returns, while the TV plays.
 * @param {string} props.title
 * @param {string} [props.subtitle] - The episode, the year or the artist.
 * @param {React.ReactNode} props.art
 * @param {string} [props.artLabel] - What pressing the picture does, when that is not opening the player.
 * @param {() => void} [props.onArt] - Does it.
 * @param {() => void} props.onOpen - Opens the player.
 */
export default function TvRow({ status, title, subtitle, art, artLabel, onArt, onOpen }) {
  const duration = Number(status.duration) || 0;
  return (
    <PlayerDock label="TV remote">
      <MiniPlayer
        line={<PlayedLine share={duration > 0 ? (Number(status.position) || 0) / duration : 0} />}
        art={art}
        artLabel={artLabel}
        onArt={onArt}
        title={title}
        subtitle={<OnTv detail={subtitle} />}
        openLabel="Open the player"
        onOpen={onOpen}
      >
        <PlayButton playing={!status.paused} disabled={Boolean(status.loading)} onClick={() => tvPress("toggle")} />
        <PlayerButton label="Next" size={38} disabled={!(status.count > 1)} onClick={() => tvPress("next")}>
          <SkipNextRoundedIcon />
        </PlayerButton>
      </MiniPlayer>
    </PlayerDock>
  );
}
