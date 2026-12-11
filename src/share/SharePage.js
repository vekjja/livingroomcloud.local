import React, { useEffect, useRef, useState } from "react";
import { Box, Button, Typography } from "@mui/material";
import LockRoundedIcon from "@mui/icons-material/LockRounded";
import Logo from "../components/common/Logo";
import { pillSx, primaryPillSx } from "../components/common/controls";
import { PasswordField } from "../components/deviceSettings/settingsUi";
import { MUTED } from "../theme/colors";
import { useCountdown, waitWords } from "../utils/countdown";
import { useEvent } from "../utils/useEvent";
import ShareSong from "./ShareSong";
import ShareVideo from "./ShareVideo";
import { ended, openLink } from "./link";
import { fadeLogo, hideLogo, showLogo, spinUp } from "./logo";
import { touched } from "./media";

// While the device does not answer, it is asked again this often.
const AGAIN_MS = 5000;

const SCREENS = {
  over: ["This link has had its moment", "Whatever it played isn't shared any more. Ask whoever sent it for a new one."],
  once: ["That was the one and only showing", "This link played a single time, and you had the best seat."],
  busy: ["It's a full house", "A few people are already watching. Give it a minute and try again."],
  away: ["Nobody's home right now", "The device this comes from isn't answering. We'll keep knocking."],
  unplayable: ["This browser can't play it", "The format isn't one it knows. Chrome on a computer is the best bet."],
};

function Screen({ title, children, text, icon }) {
  return (
    <Box component="main" sx={{ height: "100%", overflowY: "auto", display: "grid", placeItems: "center", p: 3, textAlign: "center" }}>
      <Box sx={{ width: "100%", maxWidth: 340 }}>
        {icon || <Logo sx={{ fontSize: 88 }} />}
        <Typography component="h1" sx={{ mt: 1.5, fontSize: "1.375rem", fontWeight: 700, lineHeight: 1.3 }}>
          {title}
        </Typography>
        {text ? <Typography sx={{ mt: 1, color: MUTED }}>{text}</Typography> : null}
        {children}
      </Box>
    </Box>
  );
}

// Asks for the password of a link that has one.
function Locked({ state, busy, onPassword }) {
  const [password, setPassword] = useState("");
  const [shown, setShown] = useState(false);
  const [left, countDown] = useCountdown();
  useEffect(() => {
    if (state.wait) countDown(state.wait);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);
  const submit = (event) => {
    event.preventDefault();
    // A phone lets a page that was tapped start with sound.
    touched();
    if (password && !left) onPassword(password);
  };
  const said = left ? `That's a lot of guesses. Try again in ${waitWords(left)}.` : state.trouble === "wrong" ? "That's not it. Have another go." : "";
  return (
    <Screen
      icon={
        <Box sx={{ display: "inline-flex", p: 2, borderRadius: "50%", bgcolor: "rgba(255, 255, 255, 0.06)", color: "primary.main" }}>
          <LockRoundedIcon sx={{ fontSize: 34 }} />
        </Box>
      }
      title="This one's locked"
      text="Whoever sent it has the password."
    >
      <Box component="form" noValidate onSubmit={submit} sx={{ mt: 3, textAlign: "left" }}>
        <PasswordField label="Password" value={password} onChange={setPassword} shown={shown} onToggle={() => setShown(!shown)} autoFocus autoComplete="off" />
        <Typography role="alert" sx={{ minHeight: 22, mt: 1, fontSize: "0.875rem", color: "error.light" }}>
          {said}
        </Typography>
        <Button type="submit" fullWidth variant="contained" disabled={busy || !password || left > 0} sx={{ ...primaryPillSx, height: 46, mt: 1, fontSize: "1rem" }}>
          {busy ? "Checking" : "Open"}
        </Button>
      </Box>
    </Screen>
  );
}

/**
 * The page a shared link opens: the password if it has one, the logo while it
 * loads, and then what it is for.
 */
export default function SharePage() {
  // `at` is "opening", "locked", "loading", "playing", or one of SCREENS.
  const [now, setNow] = useState({ at: "opening" });
  const [busy, setBusy] = useState(false);
  const started = useRef(false);

  const open = useEvent(async (password) => {
    setBusy(true);
    const { info, trouble, wait } = await openLink(password);
    setBusy(false);
    if (info) {
      document.title = info.title;
      started.current = false;
      showLogo();
      setNow({ at: "loading", info });
      return;
    }
    hideLogo();
    setNow({ at: ["password", "wrong", "locked"].includes(trouble) ? "locked" : trouble, trouble, wait });
  });

  useEffect(() => {
    open();
  }, [open]);

  // The device comes back by itself, if it does.
  useEffect(() => {
    if (now.at !== "away") return undefined;
    const timer = setTimeout(() => open(), AGAIN_MS);
    return () => clearTimeout(timer);
  }, [now, open]);

  const onReady = useEvent(async () => {
    if (started.current) return;
    started.current = true;
    await spinUp();
    setNow((was) => (was.at === "loading" ? { ...was, at: "playing" } : was));
    fadeLogo();
  });

  // It cannot be played, or not any more.
  const onTrouble = useEvent((trouble) => {
    hideLogo();
    setNow({ at: SCREENS[trouble] ? trouble : "over" });
  });

  const onEnded = useEvent(() => {
    if (!now.info.once) return;
    ended();
    setNow({ at: "once" });
  });

  if (now.at === "locked") return <Locked state={now} busy={busy} onPassword={open} />;
  if (now.info) {
    const Player = now.info.kind === "song" ? ShareSong : ShareVideo;
    return <Player info={now.info} go={now.at === "playing"} onReady={onReady} onTrouble={onTrouble} onEnded={onEnded} />;
  }
  const [title, text] = SCREENS[now.at] || [];
  if (!title) return null;
  return (
    <Screen title={title} text={text}>
      {now.at === "busy" ? (
        <Button onClick={() => open()} disabled={busy} variant="outlined" sx={{ ...pillSx, mt: 3, px: 3 }}>
          Try again
        </Button>
      ) : null}
    </Screen>
  );
}
