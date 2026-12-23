// The player app while it is the music's. The music itself belongs to the
// session. On a computer its card is drawn by MusicMini, which this tells
// whether the app is open and whether it is put away. On a phone the app is
// the Player tab, and its page is the music's card, which is the TV's remote
// too while the TV plays the music.

import React, { useEffect } from "react";
import { usePhone } from "../../../utils/phone";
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
  return <MusicCard player={player} page hidden={hidden} />;
}
