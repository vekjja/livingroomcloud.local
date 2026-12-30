// The TV's controls as pieces, for its remote and for a player that shows
// them in place of its own.

import React from "react";
import AudiotrackRoundedIcon from "@mui/icons-material/AudiotrackRounded";
import ClosedCaptionRoundedIcon from "@mui/icons-material/ClosedCaptionRounded";
import HdRoundedIcon from "@mui/icons-material/HdRounded";
import RepeatOneRoundedIcon from "@mui/icons-material/RepeatOneRounded";
import RepeatRoundedIcon from "@mui/icons-material/RepeatRounded";
import ShuffleRoundedIcon from "@mui/icons-material/ShuffleRounded";
import StopRoundedIcon from "@mui/icons-material/StopRounded";
import { PlayerButton, Timeline, Transport, VolumeControl } from "../player/PlayerControls";
import { castName } from "../../utils/cast";
import { tvPress } from "../../utils/tv";
import { useTvControls } from "./useTvControls";
import { useTvMenus } from "./TvMenus";

const REPEAT_NEXT = { off: "all", all: "one", one: "off" };
const REPEAT_LABEL = { off: "Repeat", all: "Repeating the list", one: "Repeating this song" };

/**
 * useTvPlayer answers with the pieces: `timeline` and `transport`, `volume`,
 * the buttons for what there is to choose, `stop`, `menus`, to draw beside
 * them, and `actions`, all of it for a card's menu. `share` is how far the TV
 * is, from 0 to 1. `keys` is what the keyboard does, for usePlayerKeys.
 * @param {object} status - What useTvStatus returns.
 */
export function useTvPlayer(status) {
  const tv = useTvControls(status);
  const choose = useTvMenus(status);
  const music = status?.kind === "music";
  const several = status?.count > 1;
  const seekable = (seek) => (tv.seekable ? seek : null);
  // A device of the network is stopped by its name.
  const stopLabel = castName(status) ? `Stop playing on ${castName(status)}` : "Stop the TV";

  return {
    share: tv.duration > 0 ? tv.position / tv.duration : 0,
    seek: tv.seekTo,
    keys: {
      toggle: () => tvPress("toggle"),
      next: () => tvPress("next"),
      previous: () => tvPress("previous"),
      ...(tv.seekable ? { back: () => tv.skip(-1), forward: () => tv.skip(1) } : null),
      mute: tv.toggleMute,
    },
    menus: choose.menus,
    timeline: (props) => (
      <Timeline value={tv.position} duration={tv.duration} disabled={!tv.seekable} onScrub={tv.scrubTo} onCommit={tv.seekTo} {...props} />
    ),
    transport: (props) => (
      <Transport
        playing={!status.paused}
        disabled={status.loading}
        onToggle={() => tvPress("toggle")}
        onPrevious={several ? () => tvPress("previous") : null}
        onNext={several ? () => tvPress("next") : null}
        {...(music
          ? {
              before: (
                <PlayerButton className="pc-end" label={status.shuffle ? "Shuffle is on" : "Shuffle"} active={status.shuffle} disabled={!several} onClick={() => tvPress("shuffle", !status.shuffle)}>
                  <ShuffleRoundedIcon />
                </PlayerButton>
              ),
              after: (
                <PlayerButton
                  className="pc-end"
                  label={REPEAT_LABEL[status.repeat] || REPEAT_LABEL.off}
                  active={status.repeat === "all" || status.repeat === "one"}
                  onClick={() => tvPress("repeat", REPEAT_NEXT[status.repeat] || "all")}
                >
                  {status.repeat === "one" ? <RepeatOneRoundedIcon /> : <RepeatRoundedIcon />}
                </PlayerButton>
              ),
            }
          : { onBack: seekable(() => tv.skip(-1)), onForward: seekable(() => tv.skip(1)) })}
        {...props}
      />
    ),
    volume: <VolumeControl remote={castName(status) || true} volume={tv.volume} muted={Boolean(status?.muted)} onVolume={tv.changeVolume} onToggleMute={tv.toggleMute} />,
    audio: choose.audio ? (
      <PlayerButton className="pc-choice" label="Audio" {...choose.audio}>
        <AudiotrackRoundedIcon />
      </PlayerButton>
    ) : null,
    subtitles: choose.subtitle ? (
      <PlayerButton className="pc-choice" label="Subtitles" {...choose.subtitle}>
        <ClosedCaptionRoundedIcon />
      </PlayerButton>
    ) : null,
    resolution:
      choose.resolution && !music ? (
        <PlayerButton className="pc-mode" {...choose.resolution}>
          <HdRoundedIcon />
        </PlayerButton>
      ) : null,
    stop: (
      <PlayerButton className="pc-stop" label={stopLabel} size={32} onClick={() => tvPress("stop")}>
        <StopRoundedIcon />
      </PlayerButton>
    ),
    actions: [
      choose.audio && { label: "Audio", icon: AudiotrackRoundedIcon, onClick: choose.audio.onClick },
      choose.subtitle && { label: "Subtitles", icon: ClosedCaptionRoundedIcon, active: choose.subtitle.active, onClick: choose.subtitle.onClick },
      choose.resolution && !music && { label: choose.resolution.label, icon: HdRoundedIcon, active: choose.resolution.active, onClick: choose.resolution.onClick },
      music && { label: status.shuffle ? "Shuffle is on" : "Shuffle", icon: ShuffleRoundedIcon, active: status.shuffle, disabled: !several, onClick: () => tvPress("shuffle", !status.shuffle) },
      music && {
        label: REPEAT_LABEL[status.repeat] || REPEAT_LABEL.off,
        icon: status.repeat === "one" ? RepeatOneRoundedIcon : RepeatRoundedIcon,
        active: status.repeat === "all" || status.repeat === "one",
        onClick: () => tvPress("repeat", REPEAT_NEXT[status.repeat] || "all"),
      },
      { label: stopLabel, icon: StopRoundedIcon, onClick: () => tvPress("stop") },
    ],
  };
}
