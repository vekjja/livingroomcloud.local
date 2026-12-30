/**
 * The remote for the TV: the screen plugged into the device. While a video
 * or music plays there, every computer has it as a player card, as long as
 * the dashboard is open, so anyone in the room can pause, skip, or stop. A
 * phone has it in the Player tab, and as a row over the tabs while another
 * app is in view. With nothing on the TV it is not there.
 *
 * The players and this remote are one. A player that shows the TV's side
 * has the same controls itself, and more: the lyrics of the song, what to
 * watch next, and the button that brings it back to this browser. The
 * remote stays away while one does, and while something plays in this
 * browser, and is back after that.
 */

import React from "react";
import { Box } from "@mui/material";
import TvRoundedIcon from "@mui/icons-material/TvRounded";
import { requestModuleOpen } from "../modules/moduleFocus";
import { ArtTile } from "../modules/music/musicUi";
import PlayerCard from "../player/PlayerCard";
import { useDockTaken } from "../player/useDocked";
import { usePhone } from "../../utils/phone";
import { useSoundOwner } from "../../utils/sound";
import { whereOn } from "../../utils/cast";
import { remoteOut, useTvHosted, useTvStatus } from "../../utils/tv";
import TvRow, { OnTv } from "./TvRow";
import TvScreen from "./TvScreen";
import { useTvMedia } from "./tvMedia";
import { useTvPlayer } from "./useTvPlayer";

export default function TvRemote() {
  const status = useTvStatus();
  const shown = useTvMedia(status);
  const hosted = useTvHosted();
  const taken = useDockTaken();
  const phone = usePhone();
  const owner = useSoundOwner();
  const music = status?.kind === "music";
  if (!shown || hosted[music ? "music" : "video"]) return null;
  // On a phone the players are the remote: the music's draws its own row,
  // and the video's does once it is open. Until then the row is here, and
  // a press on it opens that player. What plays in this browser comes first.
  if (phone) {
    if (music || owner) return null;
    return <TvRow status={status} title={shown.title} subtitle={shown.detail} art={<Picture shown={shown} low />} onOpen={() => requestModuleOpen({ type: "moviePlayer" })} />;
  }
  // What plays in this browser has nowhere else to be controlled from.
  if (taken) return null;
  return <TvCard status={status} shown={shown} />;
}

/**
 * TvCard is the remote. The picture is on the TV, so this has the poster when
 * it is tall enough. A video's player has more about it, such as what to
 * watch next, and the name opens that.
 * @param {Object} props
 * @param {Object} props.status - What useTvStatus returns.
 * @param {Object} props.shown - What useTvMedia makes of it.
 */
function TvCard({ status, shown }) {
  const tv = useTvPlayer(status);
  const music = status.kind === "music";
  return (
    <>
      <PlayerCard
        kind="tv"
        label="TV remote"
        card={{ title: shown.title, subtitle: [whereOn(status), shown.detail].filter(Boolean).join(" · "), art: shown.art, progress: () => tv.share }}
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

// What is on the TV, small. `low` is for the row over a phone's tabs, which
// is as high as the music's.
function Picture({ shown, music, low }) {
  if (shown.art) {
    return (
      <Box
        component="img"
        alt=""
        src={shown.art}
        sx={{ width: music ? 44 : low ? 31 : 34, height: music || low ? 44 : 48, objectFit: "cover", borderRadius: music ? "6px" : 1, flex: "0 0 auto", bgcolor: "#000" }}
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
