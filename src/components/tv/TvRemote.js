/**
 * The remote for the TV: the screen plugged into the device. While a video
 * or music plays there, every computer has it as a player card, as long as
 * the dashboard is open, so anyone in the room can pause, skip, or stop. A
 * phone has it in the Player tab. With nothing on the TV it is not there.
 *
 * The players and this remote are one. A player that shows the TV's side
 * has the same controls itself. The remote stays away while one does, and
 * while something plays in this browser, and is back after that.
 */

import React from "react";
import { Box } from "@mui/material";
import TvRoundedIcon from "@mui/icons-material/TvRounded";
import { requestModuleOpen } from "../modules/moduleFocus";
import { ArtTile } from "../modules/music/musicUi";
import PlayerCard from "../player/PlayerCard";
import { useDockTaken } from "../player/useDocked";
import { usePhone } from "../../utils/phone";
import { remoteOut, useTvHosted, useTvStatus } from "../../utils/tv";
import TvScreen from "./TvScreen";
import { useTvMedia } from "./tvMedia";
import { useTvPlayer } from "./useTvPlayer";

export default function TvRemote() {
  const status = useTvStatus();
  const shown = useTvMedia(status);
  const hosted = useTvHosted();
  const taken = useDockTaken();
  const phone = usePhone();
  // What plays in this browser has nowhere else to be controlled from.
  if (phone || !shown || taken || hosted[status.kind === "music" ? "music" : "video"]) return null;
  return <TvCard status={status} shown={shown} />;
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

/**
 * TvCard is the remote. The picture is on the TV, so this has the poster when
 * it is tall enough. A video's player has more about it, such as what to
 * watch next, and the name opens that.
 * @param {Object} props
 * @param {Object} props.status - What useTvStatus returns.
 * @param {Object} props.shown - What useTvMedia makes of it.
 * @param {boolean} [props.page] - The Player tab's page on a phone.
 * @param {boolean} [props.hidden]
 */
export function TvCard({ status, shown, page, hidden }) {
  const tv = useTvPlayer(status);
  const music = status.kind === "music";
  return (
    <>
      <PlayerCard
        kind="tv"
        label="TV remote"
        page={page}
        hidden={hidden}
        card={{ title: shown.title, subtitle: ["On the TV", shown.detail].filter(Boolean).join(" · "), art: shown.art, progress: () => tv.share }}
        onOut={remoteOut.set}
        title={shown.title}
        subtitle={<OnTv detail={shown.detail} />}
        titleLabel={music ? undefined : "Open the player"}
        onTitle={music ? undefined : () => requestModuleOpen({ type: "moviePlayer" })}
        art={<Picture shown={shown} music={music} />}
        picture={<TvScreen title={shown.title} subtitle={shown.detail} art={shown.art} />}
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
        actions={tv.actions}
      />
      {tv.menus}
    </>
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
