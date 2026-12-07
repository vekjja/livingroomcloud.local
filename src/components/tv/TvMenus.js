/**
 * The menus of the TV's controls: its audio track, its subtitles, and the
 * resolution of its screen. The remote and the video player card both use
 * them.
 */

import React, { useState } from "react";
import ChoiceMenu, { playerMenu } from "../common/ChoiceMenu";
import { tvPress } from "../../utils/tv";

const NAMES = { "7680x4320": "8K", "3840x2160": "4K", "2560x1440": "1440p", "1920x1080": "1080p", "1280x720": "720p" };

// "1080p" for a common size and "1600×900" otherwise.
const resolutionLabel = (mode) => NAMES[mode] || mode.replace("x", "×");

const tracks = (list) => (list || []).map(({ id, label }) => ({ value: id, label }));

/**
 * useTvMenus answers with what there is to choose on this TV right now, the
 * handler that opens each menu, and `menus`, to draw beside the buttons.
 * @param {object} status what useTvStatus returns
 */
export function useTvMenus(status) {
  // Which menu is open, and the button it opens from.
  const [open, setOpen] = useState({ name: "", anchor: null });
  const opener = (name) => (event) => setOpen({ name, anchor: event.currentTarget });
  const modes = status.modes || [];

  const menu = {
    audio: { options: tracks(status.audios), value: status.audio, pick: (id) => tvPress("audio", id) },
    subtitle: {
      options: [{ value: 0, label: "Off" }, ...tracks(status.subtitles)],
      value: status.subtitle > 0 ? status.subtitle : 0,
      pick: (id) => tvPress("subtitle", id),
    },
    // The first choice is the resolution the screen asks for itself. The
    // others drive it at a lower one, which is easier on a small Pi. Changing
    // it restarts the TV's player, and what was playing carries on a few
    // seconds later.
    resolution: {
      options: [
        { value: "auto", label: status.native ? `Automatic (${resolutionLabel(status.native)})` : "Automatic" },
        ...modes.map((mode) => ({ value: mode, label: resolutionLabel(mode) })),
      ],
      value: status.mode || "auto",
      pick: (mode) => mode !== (status.mode || "auto") && tvPress("resolution", mode),
    },
  }[open.name || "audio"];

  return {
    audio: (status.audios || []).length > 1 ? { onClick: opener("audio") } : null,
    subtitle: status.subtitles?.length ? { onClick: opener("subtitle"), active: status.subtitle > 0 } : null,
    resolution:
      status.available && modes.length > 1
        ? {
            onClick: opener("resolution"),
            active: Boolean(status.mode),
            label: `Resolution${status.display ? `: ${resolutionLabel(status.display)}` : ""}`,
          }
        : null,
    menus: (
      <ChoiceMenu
        {...playerMenu}
        anchor={open.anchor}
        options={menu.options}
        value={menu.value}
        onPick={menu.pick}
        onClose={() => setOpen({ name: open.name, anchor: null })}
      />
    ),
  };
}
