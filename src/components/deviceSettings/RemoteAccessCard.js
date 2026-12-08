/**
 * Remote access: reach this dashboard from outside the home network.
 *
 * Turning it on connects the device to livingroom.cloud. A code then links
 * it to an account there, and that account's owner can open the dashboard
 * from anywhere. The owner can let other people onto the couch: they open
 * the same dashboard by signing in with their own Google account. An admin
 * changes all of it at home or through livingroom.cloud. The code to link
 * the device is only given out at home. Through livingroom.cloud, turning
 * remote access off or unlinking ends that visit, so the card asks first.
 */

import React, { useCallback, useEffect, useState } from "react";
import {
  Box,
  Button,
  Collapse,
  InputBase,
  Link,
  Switch,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from "@mui/material";
import PublicRoundedIcon from "@mui/icons-material/PublicRounded";
import PublicOffRoundedIcon from "@mui/icons-material/PublicOffRounded";
import LinkRoundedIcon from "@mui/icons-material/LinkRounded";
import LinkOffRoundedIcon from "@mui/icons-material/LinkOffRounded";
import PersonRoundedIcon from "@mui/icons-material/PersonRounded";
import WeekendRoundedIcon from "@mui/icons-material/WeekendRounded";
import QRCode from "qrcode";
import { MONO, MUTED } from "../../theme/colors";
import { usePoll } from "../../utils/live";
import { CopyButton, pillFieldSx, pillSx, primaryPillSx } from "../common/controls";
import Prompt from "../common/Prompt";
import { SettingsNote, SettingsRow, SettingsSection } from "./settingsUi";
import {
  fetchCouch,
  fetchRemote,
  plainAddress,
  remoteSummary,
  requestPairing,
  seatGuest,
  setRemoteEnabled,
  unlinkRemote,
  unseatGuest,
} from "../../utils/remote";

const POLL_MS = 5000;
// While a code is on screen the owner is typing it in somewhere else, so
// look for the result more often.
const POLL_WAITING_MS = 2000;

const removeSx = { ...pillSx, fontWeight: 700, color: "error.main" };

function minutesLeft(until) {
  const seconds = Math.max(0, Math.round((until - Date.now()) / 1000));
  if (seconds >= 90) return `${Math.round(seconds / 60)} minutes`;
  if (seconds >= 60) return "a minute";
  return `${seconds} seconds`;
}

function PairingCode({ pairing, onDone }) {
  const [qr, setQr] = useState("");
  const [, tick] = useState(0);

  useEffect(() => {
    let live = true;
    QRCode.toDataURL(pairing.claimUrl, { margin: 1, width: 168 }).then(
      (url) => live && setQr(url),
      () => live && setQr("")
    );
    return () => {
      live = false;
    };
  }, [pairing.claimUrl]);

  useEffect(() => {
    const timer = setInterval(() => {
      if (Date.now() >= pairing.until) onDone();
      else tick((n) => n + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [pairing.until, onDone]);

  return (
    <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 2.5, px: 2, py: 2 }}>
      {qr ? (
        <Box
          component="img"
          src={qr}
          alt="QR code that opens livingroom.cloud with this code filled in"
          sx={{ width: 132, height: 132, borderRadius: 1.5, flex: "0 0 auto", bgcolor: "#fff" }}
        />
      ) : null}
      <Box sx={{ minWidth: 0, flex: "1 1 220px" }}>
        <Typography sx={{ fontSize: "0.8125rem", color: MUTED }}>
          Sign in at{" "}
          <Link href={pairing.claimUrl} target="_blank" rel="noopener noreferrer" underline="hover">
            livingroom.cloud
          </Link>{" "}
          and enter this code, or scan the QR code with your phone.
        </Typography>
        <Typography
          aria-label={`Code ${pairing.code.split("").join(" ")}`}
          sx={{
            my: 1,
            fontFamily: MONO,
            fontSize: "2rem",
            fontWeight: 700,
            letterSpacing: 4,
            color: "primary.main",
            userSelect: "all",
          }}
        >
          {pairing.code}
        </Typography>
        <Typography sx={{ fontSize: "0.8125rem", color: MUTED }}>
          Good for {minutesLeft(pairing.until)}. Whoever enters it can open this dashboard from anywhere.
        </Typography>
      </Box>
    </Box>
  );
}

// RoleSwitch picks what a guest may do: watch and listen, or everything.
function RoleSwitch({ value, onChange, disabled, label }) {
  return (
    <ToggleButtonGroup
      size="small"
      exclusive
      value={value}
      disabled={disabled}
      aria-label={label}
      onChange={(_, next) => {
        if (next && next !== value) onChange(next);
      }}
      sx={{
        flex: "0 0 auto",
        "& .MuiToggleButton-root": { py: 0.25, px: 1.25, fontSize: "0.75rem", lineHeight: 1.6 },
      }}
    >
      <ToggleButton value="viewer">Viewer</ToggleButton>
      <ToggleButton value="downloader">Downloader</ToggleButton>
      <ToggleButton value="admin">Admin</ToggleButton>
    </ToggleButtonGroup>
  );
}

// What each role may do, in a line.
const ROLE_DETAIL = {
  admin: "Admin · can do what you can from outside",
  downloader: "Downloader · can watch, listen, and find and download videos",
  viewer: "Viewer · can watch and listen",
};

// Couch lists the people the owner lets open this dashboard from outside,
// and adds and removes them. It is shown to an admin, at home or through
// livingroom.cloud, for a device that is linked: only then is there an
// owner to share for.
function Couch() {
  const [couch, setCouch] = useState(null);
  const [email, setEmail] = useState("");
  // What somebody added from here may do. Watching is the safe default.
  const [newRole, setNewRole] = useState("viewer");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const run = useCallback(async (work) => {
    setBusy(true);
    setError("");
    try {
      setCouch(await work());
      return true;
    } catch (err) {
      setError(err?.message || "That did not work");
      return false;
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    run(fetchCouch);
  }, [run]);

  const guests = couch?.guests || [];
  // A site from before there were roles gives none: each guest then had
  // the owner's reach.
  const roleOf = (guest) => couch?.roles?.[guest] || "admin";
  const full = Boolean(couch?.max) && guests.length >= couch.max;
  const typed = email.trim();

  const add = async (event) => {
    event?.preventDefault();
    if (!typed || busy) return;
    if (await run(() => seatGuest(typed, newRole))) setEmail("");
  };

  return (
    <>
      <SettingsRow
        icon={<WeekendRoundedIcon />}
        label="On the couch"
        detail={
          guests.length
            ? "These people can open this dashboard at livingroom.cloud, signed in with Google."
            : "Let somebody else open this dashboard at livingroom.cloud. Nobody is on the couch yet."
        }
      />
      {guests.map((guest) => (
        <SettingsRow
          key={guest}
          icon={<PersonRoundedIcon />}
          label={guest}
          detail={ROLE_DETAIL[roleOf(guest)] || ROLE_DETAIL.viewer}
        >
          <RoleSwitch
            value={roleOf(guest)}
            disabled={busy}
            label={`What ${guest} may do`}
            onChange={(role) => run(() => seatGuest(guest, role))}
          />
          <Button
            size="small"
            onClick={() => run(() => unseatGuest(guest))}
            disabled={busy}
            aria-label={`Remove ${guest}`}
            sx={removeSx}
          >
            Remove
          </Button>
        </SettingsRow>
      ))}
      <Box component="form" onSubmit={add} sx={{ display: "flex", alignItems: "center", gap: 1, px: 2, py: 1.25 }}>
        <InputBase
          type="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          placeholder="name@gmail.com"
          disabled={busy || full || !couch}
          inputProps={{ "aria-label": "Google account email to add to the couch", autoCapitalize: "none", autoCorrect: "off", spellCheck: false }}
          sx={{ ...pillFieldSx, flex: "1 1 auto", height: 38, fontSize: "0.875rem" }}
        />
        <RoleSwitch value={newRole} disabled={busy || full || !couch} label="What they may do" onChange={setNewRole} />
        <Button type="submit" size="small" variant="contained" disabled={busy || full || !typed || !couch} sx={primaryPillSx}>
          Add
        </Button>
      </Box>
      <SettingsNote>
        {full
          ? `The couch is full! It seats ${couch.max}.`
          : "Add the email of their Google account. They sign in with it at livingroom.cloud and find this device under \"Shared with you\". Viewers can watch and listen; downloaders can also find and download videos; admins can change things too, so save that seat for people you trust."}
      </SettingsNote>
      {error ? <SettingsNote tone="error">{error}</SettingsNote> : null}
    </>
  );
}

export default function RemoteAccessCard() {
  const [status, setStatus] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [pairing, setPairing] = useState(null);
  // "off" or "unlink" while asking an admin outside to confirm.
  const [confirm, setConfirm] = useState(null);

  // When this fails, the dashboard already says the server cannot be reached.
  usePoll(fetchRemote, { every: pairing ? POLL_WAITING_MS : POLL_MS, onData: setStatus });

  // The code has done its job once an account owns the device.
  useEffect(() => {
    if (status?.linked || !status?.enabled) setPairing(null);
  }, [status?.linked, status?.enabled]);

  const run = async (work) => {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (err) {
      setError(err?.message || "That did not work");
    } finally {
      setBusy(false);
    }
  };

  const setEnabled = (on) => run(async () => setStatus(await setRemoteEnabled(on)));
  const doUnlink = () => run(async () => setStatus(await unlinkRemote()));
  const getCode = () =>
    run(async () => {
      const next = await requestPairing();
      setPairing({ ...next, until: Date.now() + (Number(next.expiresIn) || 600) * 1000 });
    });

  const clearPairing = useCallback(() => setPairing(null), []);

  const enabled = Boolean(status?.enabled);
  const online = enabled && status?.state === "online";
  // Opened through livingroom.cloud. Turning remote access off, or
  // unlinking, ends this visit, so those ask first.
  const outside = Boolean(status?.viaRelay);

  const toggle = () => {
    if (enabled && outside) setConfirm("off");
    else setEnabled(!enabled);
  };
  const unlink = () => {
    if (outside) setConfirm("unlink");
    else doUnlink();
  };
  const confirmed = () => {
    const what = confirm;
    setConfirm(null);
    if (what === "off") setEnabled(false);
    if (what === "unlink") doUnlink();
  };

  return (
    <SettingsSection
      title="Remote access"
      description="Open this dashboard from anywhere by signing in at livingroom.cloud."
    >
      <SettingsRow
        icon={<PublicRoundedIcon />}
        label="Reach this device from outside your network"
        detail={remoteSummary(status)}
        onClick={status && !busy ? toggle : undefined}
      >
        <Switch
          checked={enabled}
          disabled={!status || busy}
          onClick={(event) => event.stopPropagation()}
          onChange={toggle}
          inputProps={{ "aria-label": "Reach this device from outside your network" }}
        />
      </SettingsRow>

      <Collapse in={online && Boolean(status?.linked)} unmountOnExit>
        <SettingsRow
          icon={<PersonRoundedIcon />}
          label={status?.owner ? `Linked to ${status.owner}` : "Linked to an account"}
          detail="That account can open this dashboard from anywhere."
        >
          <Button size="small" onClick={unlink} disabled={busy} sx={removeSx}>
            Unlink
          </Button>
        </SettingsRow>
        {status?.url ? (
          <SettingsRow icon={<LinkRoundedIcon />} label="Address from outside" detail={plainAddress(status.url)} mono>
            <CopyButton text={status.url} label="Copy address" />
          </SettingsRow>
        ) : null}
      </Collapse>

      <Collapse in={online && Boolean(status?.linked)} unmountOnExit>
        <Couch />
      </Collapse>

      <Collapse in={online && !status?.linked && !outside} unmountOnExit>
        {pairing ? (
          <PairingCode pairing={pairing} onDone={clearPairing} />
        ) : (
          <SettingsRow
            icon={<LinkRoundedIcon />}
            label="Link this device to your account"
            detail="Get a code, then enter it at livingroom.cloud."
          >
            <Button
              size="small"
              variant="contained"
              onClick={getCode}
              disabled={busy}
              sx={primaryPillSx}
            >
              Get a code
            </Button>
          </SettingsRow>
        )}
      </Collapse>

      {error ? <SettingsNote tone="error">{error}</SettingsNote> : null}

      <Prompt
        open={Boolean(confirm)}
        danger
        icon={confirm === "unlink" ? LinkOffRoundedIcon : PublicOffRoundedIcon}
        title={confirm === "unlink" ? "Unlink this device?" : "Turn off remote access?"}
        detail={
          confirm === "unlink"
            ? "You're visiting through livingroom.cloud, so unlinking signs you out of this device, and everyone on the couch loses access too. Linking it again takes a code from its Settings, at home."
            : "You're visiting through livingroom.cloud, so this ends your visit, and everyone on the couch's too. To turn it back on, you'll need to be home, on the same Wi-Fi as the device."
        }
        onClose={() => setConfirm(null)}
        cancel={confirm === "unlink" ? "Keep it linked" : "Keep it on"}
        go={confirm === "unlink" ? "Unlink" : "Turn it off"}
        onGo={confirmed}
      />
    </SettingsSection>
  );
}
