// What the two players have in common: the menu of speeds, and the keys.

import React, { useEffect, useState } from "react";
import { Box } from "@mui/material";
import { PlayerButton, pressKey } from "../components/player/PlayerControls";
import { useEvent } from "../utils/useEvent";

export const SKIP_SECONDS = 10;
export const VOLUME_STEP = 0.05;

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2].map((value) => ({ value, label: value === 1 ? "Normal" : `${value}×` }));

/** useRate is the speed an element plays at, and the menu that changes it. */
export function useRate(element) {
  const [rate, setRate] = useState(1);
  const choose = (value) => {
    setRate(value);
    element.defaultPlaybackRate = value;
    element.playbackRate = value;
  };
  return { rate, menu: { options: SPEEDS, value: rate, onPick: choose } };
}

export function RateButton({ rate, onClick }) {
  return (
    <PlayerButton className="pc-speed" label="Playback speed" active={rate !== 1} onClick={onClick}>
      <Box component="span" sx={{ fontSize: "0.8125rem", fontWeight: 700 }}>
        {rate}×
      </Box>
    </PlayerButton>
  );
}

/** usePageKeys has the player listen to the whole page, as there is nothing else on it. */
export function usePageKeys(controls, onPressed) {
  const press = useEvent((event) => {
    if (pressKey(event, controls)) onPressed?.();
  });
  useEffect(() => {
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
  }, [press]);
}

/**
 * start begins to play with sound. A browser may not let a page do that until
 * it has been tapped, and then it answers "refused".
 */
export async function start(element) {
  try {
    await element.play();
    return "";
  } catch (err) {
    if (err?.name === "NotAllowedError") return "refused";
    if (err?.name === "AbortError") return "";
    throw err;
  }
}
