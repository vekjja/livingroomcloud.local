import React, { useEffect, useRef, useState } from "react";
import { Box, Button, ButtonBase, InputBase, Slider, Switch, Typography } from "@mui/material";
import { alpha } from "@mui/material/styles";
import CheckRoundedIcon from "@mui/icons-material/CheckRounded";
import ContentCopyRoundedIcon from "@mui/icons-material/ContentCopyRounded";
import IosShareRoundedIcon from "@mui/icons-material/IosShareRounded";
import LockRoundedIcon from "@mui/icons-material/LockRounded";
import LooksOneRoundedIcon from "@mui/icons-material/LooksOneRounded";
import ScheduleRoundedIcon from "@mui/icons-material/ScheduleRounded";
import SkipNextRoundedIcon from "@mui/icons-material/SkipNextRounded";
import { MONO, MUTED } from "../../theme/colors";
import { copyText } from "../../utils/clipboard";
import { clockOf, closeShare, linkAt, liveShares, makeShare, openSheet, secondsOf, sheetFor, useAskedShare } from "../../utils/shares";
import Prompt from "../common/Prompt";
import { pillFieldSx, pillSx } from "../common/controls";
import { PasswordField, SettingsRow, SettingsSection } from "../deviceSettings/settingsUi";
import { requestModuleOpen } from "../modules/moduleFocus";
import { rememberSession } from "../modules/moduleSession";

const SHORTEST_PASSWORD = 4;

const LIVES = [
  { days: 1, label: "A day" },
  { days: 7, label: "A week" },
  { days: 30, label: "A month" },
  { days: 0, label: "Always" },
];

// Why no link can be made, in words for a dialog.
const TROUBLE = {
  off: ["Turn on remote access first", "People open your link through livingroom.cloud, so it needs a way to reach this device."],
  unlinked: ["Link this device first", "People open your link through livingroom.cloud. Link this device to your account there, and you're set."],
  offline: ["Can't reach livingroom.cloud", "That's the way in for people with your link. Give it a moment and try again."],
};

function Lives({ value, onChange, disabled }) {
  return (
    <Box role="group" aria-label="How long the link works" sx={{ display: "flex", flexWrap: "wrap", gap: 0.75, px: 2, pb: 1.5 }}>
      {LIVES.map(({ days, label }) => {
        const on = days === value;
        return (
          <ButtonBase
            key={days}
            aria-pressed={on}
            disabled={disabled}
            onClick={() => onChange(days)}
            sx={(theme) => ({
              px: 1.5,
              height: 34,
              borderRadius: "17px",
              fontSize: "0.8125rem",
              fontWeight: 600,
              color: on ? "#000" : "text.primary",
              bgcolor: on ? "primary.main" : "rgba(255, 255, 255, 0.07)",
              "&:hover": { bgcolor: on ? "primary.main" : alpha(theme.palette.primary.main, 0.18) },
              "&.Mui-focusVisible": { outline: "2px solid", outlineColor: "primary.main", outlineOffset: 2 },
            })}
          >
            {label}
          </ButtonBase>
        );
      })}
    </Box>
  );
}

function Toggle({ icon, label, detail, on, onChange, disabled }) {
  return (
    <SettingsRow icon={icon} label={label} detail={detail} onClick={disabled ? undefined : () => onChange(!on)}>
      <Switch checked={on} disabled={disabled} onClick={(event) => event.stopPropagation()} onChange={(event) => onChange(event.target.checked)} inputProps={{ "aria-label": label }} />
    </SettingsRow>
  );
}

/**
 * StartAt picks the moment a link starts at: a slider over the whole of it
 * when its length is known, and the time itself, which can be typed.
 */
function StartAt({ value, duration, onChange, disabled }) {
  const [text, setText] = useState(clockOf(value));
  // The last second would be over before it began.
  const most = duration > 2 ? Math.floor(duration) - 1 : Infinity;
  const move = (seconds) => {
    setText(clockOf(seconds));
    onChange(seconds);
  };
  const type = (typed) => {
    setText(typed);
    const seconds = secondsOf(typed);
    if (seconds <= most) onChange(seconds);
  };
  return (
    <Box sx={{ display: "flex", alignItems: "center", gap: 2, pl: 2.5, pr: 2, pb: 1.5 }}>
      {Number.isFinite(most) ? (
        <Slider
          size="small"
          aria-label="Where the link starts"
          getAriaValueText={clockOf}
          min={0}
          max={most}
          step={1}
          value={Math.min(value, most)}
          disabled={disabled}
          onChange={(_, seconds) => move(seconds)}
          sx={{ flex: "1 1 auto", "& .MuiSlider-rail": { opacity: 0.3 } }}
        />
      ) : null}
      <Box sx={{ ...pillFieldSx, flex: Number.isFinite(most) ? "0 0 auto" : "1 1 auto", width: Number.isFinite(most) ? 92 : undefined, height: 36 }}>
        <InputBase
          value={text}
          disabled={disabled}
          onChange={(event) => type(event.target.value)}
          onBlur={() => setText(clockOf(value))}
          placeholder="0:00"
          autoComplete="off"
          inputProps={{ "aria-label": "Start time, as minutes and seconds", enterKeyHint: "done", style: { textAlign: "center" } }}
          sx={{ flex: "1 1 auto", minWidth: 0, fontSize: "0.875rem", fontVariantNumeric: "tabular-nums" }}
        />
      </Box>
    </Box>
  );
}

// The link, once it is made.
function Ready({ made, what, onClose }) {
  const [copied, setCopied] = useState(false);
  const sheet = sheetFor({ url: made.url, title: what.title });
  const copy = async () => setCopied(await copyText(made.url));

  const go = sheet ? "Share" : copied ? "Copied" : "Copy the link";
  const press = () => {
    if (!sheet) copy();
    else if (sheet === "here") openSheet({ url: made.url, title: what.title });
    else window.open(sheet, "_blank", "noopener");
  };
  const facts = [made.at ? `It starts at ${clockOf(made.at)}.` : "", made.password ? "It asks for the password." : "", made.once ? "It plays once, for whoever starts it first." : ""]
    .filter(Boolean)
    .join(" ");

  return (
    <Prompt
      icon={CheckRoundedIcon}
      picture={what.picture}
      title="Your link is ready"
      detail={facts || `Anyone who has it can ${what.kind === "song" ? "listen" : "watch"}.`}
      onClose={onClose}
      cancel="Done"
      go={go}
      onGo={press}
      aside={
        sheet ? (
          <Button onClick={copy} startIcon={copied ? <CheckRoundedIcon /> : <ContentCopyRoundedIcon />} sx={{ ...pillSx, color: copied ? "success.main" : "text.primary" }}>
            {copied ? "Copied" : "Copy"}
          </Button>
        ) : null
      }
    >
      <Box
        component="output"
        sx={{ display: "block", px: 1.5, py: 1.25, borderRadius: 2, bgcolor: "rgba(255, 255, 255, 0.05)", fontFamily: MONO, fontSize: "0.8125rem", lineHeight: 1.5, overflowWrap: "anywhere", userSelect: "all" }}
      >
        {made.url}
      </Box>
    </Prompt>
  );
}

function Ask({ what }) {
  const [locked, setLocked] = useState(false);
  const [password, setPassword] = useState("");
  const [shown, setShown] = useState(false);
  const [once, setOnce] = useState(false);
  const [days, setDays] = useState(7);
  // Whether the link starts partway in, and at which second: the one that
  // plays at the moment this is switched on, as it plays on meanwhile.
  const now = () => Math.max(0, Math.floor(Number(what.at?.()) || 0));
  const [partway, setPartway] = useState(false);
  const [at, setAt] = useState(now);
  const startPartway = (on) => {
    if (on) setAt(now());
    setPartway(on);
  };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [reason, setReason] = useState("");
  const [made, setMade] = useState(null);

  // There may be no way in from outside. That is said before anything is filled in.
  useEffect(() => {
    let gone = false;
    liveShares.refresh().then(
      (answer) => !gone && setReason(answer?.reason || ""),
      () => {}
    );
    return () => {
      gone = true;
    };
  }, []);

  const make = async () => {
    setBusy(true);
    setError("");
    try {
      const link = await makeShare({ kind: what.kind, path: what.path, password: locked ? password : "", once, days });
      const from = partway ? at : 0;
      const url = linkAt(link.url, from);
      setMade({ ...link, url, at: from >= 1 ? from : 0 });
      // It is shared right away where the browser still takes this for the
      // press. Where it does not, the button is there.
      if (sheetFor({ url, title: what.title }) === "here") openSheet({ url, title: what.title });
    } catch (err) {
      setReason(err.body?.reason in TROUBLE ? err.body.reason : "");
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  if (made) return <Ready made={made} what={what} onClose={closeShare} />;

  if (TROUBLE[reason]) {
    const [title, detail] = TROUBLE[reason];
    const settings = () => {
      closeShare();
      rememberSession("deviceSettings", "tab", "security");
      requestModuleOpen({ type: "settings" });
    };
    return (
      <Prompt icon={IosShareRoundedIcon} title={title} detail={detail} onClose={closeShare} cancel="Not now" go={reason === "offline" ? "" : "Open Settings"} onGo={settings} />
    );
  }

  const verb = what.kind === "song" ? "listen" : "watch";
  return (
    <Prompt
      icon={IosShareRoundedIcon}
      picture={what.picture}
      title={`Share ${what.title}`}
      detail={`Anyone with the link can ${verb}, no account needed.`}
      onClose={closeShare}
      go="Make the link"
      going="Making it"
      onGo={make}
      busy={busy}
      ready={!locked || password.length >= SHORTEST_PASSWORD}
      error={error}
      width={440}
    >
      <SettingsSection>
        <Toggle icon={<LockRoundedIcon />} label="Ask for a password" detail="They need it before anything plays." on={locked} onChange={setLocked} disabled={busy} />
        {locked ? (
          <Box sx={{ px: 2, py: 1.5 }}>
            <PasswordField
              label="Password"
              helperText={password && password.length < SHORTEST_PASSWORD ? `At least ${SHORTEST_PASSWORD} characters` : "Send it separately from the link."}
              value={password}
              onChange={setPassword}
              shown={shown}
              onToggle={() => setShown(!shown)}
              disabled={busy}
              autoFocus
            />
          </Box>
        ) : null}
        <Box>
          <Toggle
            icon={<SkipNextRoundedIcon />}
            label={partway ? `Starts at ${clockOf(at)}` : "Start partway in"}
            detail={partway ? "Slide to another moment, or type it." : at >= 1 ? "Opens right where it is now." : "Skip straight to the good bit."}
            on={partway}
            onChange={startPartway}
            disabled={busy}
          />
          {partway ? <StartAt value={at} duration={what.duration || 0} onChange={setAt} disabled={busy} /> : null}
        </Box>
        <Toggle icon={<LooksOneRoundedIcon />} label="Plays only once" detail="The first person to press play gets it." on={once} onChange={setOnce} disabled={busy} />
        <Box>
          <SettingsRow icon={<ScheduleRoundedIcon />} label="Works for" />
          <Lives value={days} onChange={setDays} disabled={busy} />
        </Box>
      </SettingsSection>
      {what.convert ? (
        <Typography sx={{ px: 0.5, mt: -1.5, mb: 0.5, fontSize: "0.8125rem", lineHeight: 1.45, color: MUTED }}>
          This one isn't converted yet, so a few browsers won't be able to play it.
        </Typography>
      ) : null}
    </Prompt>
  );
}

/** ShareHost is where the dialog shows, whatever asked for it. */
export default function ShareHost() {
  const what = useAskedShare();
  const turn = useRef({ what: null, n: 0 });
  if (what !== turn.current.what) turn.current = { what, n: turn.current.n + 1 };
  return what ? <Ask key={turn.current.n} what={what} /> : null;
}
