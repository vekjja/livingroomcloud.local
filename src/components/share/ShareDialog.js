import React, { useEffect, useRef, useState } from "react";
import { Box, Button, ButtonBase, Switch, Typography } from "@mui/material";
import { alpha } from "@mui/material/styles";
import CheckRoundedIcon from "@mui/icons-material/CheckRounded";
import ContentCopyRoundedIcon from "@mui/icons-material/ContentCopyRounded";
import IosShareRoundedIcon from "@mui/icons-material/IosShareRounded";
import LockRoundedIcon from "@mui/icons-material/LockRounded";
import LooksOneRoundedIcon from "@mui/icons-material/LooksOneRounded";
import ScheduleRoundedIcon from "@mui/icons-material/ScheduleRounded";
import { MONO, MUTED } from "../../theme/colors";
import { copyText } from "../../utils/clipboard";
import { closeShare, liveShares, makeShare, openSheet, sheetFor, useAskedShare } from "../../utils/shares";
import Prompt from "../common/Prompt";
import { pillSx } from "../common/controls";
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
  const facts = [made.password ? "It asks for the password." : "", made.once ? "It plays once, for whoever starts it first." : ""].filter(Boolean).join(" ");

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
      setMade(link);
      // It is shared right away where the browser still takes this for the
      // press. Where it does not, the button is there.
      if (sheetFor({ url: link.url, title: what.title }) === "here") openSheet({ url: link.url, title: what.title });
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
