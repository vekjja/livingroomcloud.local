// The player app while it is the music's. The music itself belongs to the
// session. On a computer its card is drawn by MusicMini, which this tells
// whether the app is open and whether it is put away. On a phone the app is
// the Player tab, and its page is the card: the music's, or the TV's remote
// while the TV plays music.

import React, { useEffect } from "react";
import { usePhone } from "../../../utils/phone";
import { useTvStatus } from "../../../utils/tv";
import { TvCard } from "../../tv/TvRemote";
import { useTvMedia } from "../../tv/tvMedia";
import { MusicCard } from "./MusicMini";
import { musicPlayerApp, useMusic } from "./MusicSession";

export default function MusicPlayerModule({ module }) {
  const phone = usePhone();
  const hidden = Boolean(module.minimized);
  useEffect(() => {
    musicPlayerApp.set(hidden ? "hidden" : "shown");
  }, [hidden]);
  useEffect(() => () => musicPlayerApp.set("none"), []);
  return phone ? <PhonePage hidden={hidden} /> : null;
}

function PhonePage({ hidden }) {
  const { player } = useMusic();
  const status = useTvStatus();
  const shown = useTvMedia(status);
  if (shown && status?.kind === "music") return <TvCard status={status} shown={shown} page hidden={hidden} />;
  return <MusicCard player={player} page hidden={hidden} />;
}
