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

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Box,
  Button,
  Collapse,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  InputBase,
  Link,
  Switch,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from "@mui/material";
import CheckRoundedIcon from "@mui/icons-material/CheckRounded";
import ContentCopyRoundedIcon from "@mui/icons-material/ContentCopyRounded";
import PublicRoundedIcon from "@mui/icons-material/PublicRounded";
import LinkRoundedIcon from "@mui/icons-material/LinkRounded";
import PersonRoundedIcon from "@mui/icons-material/PersonRounded";
import WeekendRoundedIcon from "@mui/icons-material/WeekendRounded";
import QRCode from "qrcode";
import { MUTED, SettingsNote, SettingsRow, SettingsSection } from "./settingsUi";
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

const pillButton = { textTransform: "none", borderRadius: 5, fontWeight: 700, px: 2, boxShadow: "none" };

function minutesLeft(until) {
  const seconds = Math.max(0, Math.round((until - Date.now()) / 1000));
  if (seconds >= 90) return `${Math.round(seconds / 60)} minutes`;
  if (seconds >= 60) return "a minute";
  return `${seconds} seconds`;
}

function CopyButton({ text }) {
  const [copied, setCopied] = useState(false);
  if (typeof navigator === "undefined" || !navigator.clipboard) return null;
  return (
    <Tooltip title={copied ? "Copied" : "Copy address"}>
      <IconButton
        size="small"
        aria-label="Copy address"
        onClick={() => {
          navigator.clipboard.writeText(text).then(
            () => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            },
            () => {}
          );
        }}
        sx={{ color: copied ? "success.main" : MUTED }}
      >
        {copied ? <CheckRoundedIcon fontSize="small" /> : <ContentCopyRoundedIcon fontSize="small" />}
      </IconButton>
    </Tooltip>
  );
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
            fontFamily: "'Source Code Pro', monospace",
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
        "& .MuiToggleButton-root": { textTransform: "none", py: 0.25, px: 1.25, fontSize: "0.75rem", lineHeight: 1.6 },
      }}
    >
      <ToggleButton value="viewer">Viewer</ToggleButton>
      <ToggleButton value="admin">Admin</ToggleButton>
    </ToggleButtonGroup>
  );
}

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
  const live = useRef(true);

  const run = useCallback(async (work) => {
    setBusy(true);
    setError("");
    try {
      const next = await work();
      if (live.current) setCouch(next);
      return true;
    } catch (err) {
      if (live.current) setError(err?.message || "That did not work");
      return false;
    } finally {
      if (live.current) setBusy(false);
    }
  }, []);

  useEffect(() => {
    live.current = true;
    run(fetchCouch);
    return () => {
      live.current = false;
    };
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
          detail={roleOf(guest) === "admin" ? "Admin · can do what you can from outside" : "Viewer · can watch and listen"}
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
            sx={{ ...pillButton, color: "error.main" }}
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
          sx={{
            flex: "1 1 auto",
            minWidth: 0,
            px: 1.5,
            height: 38,
            borderRadius: 5,
            fontSize: "0.875rem",
            bgcolor: "rgba(255, 255, 255, 0.07)",
            border: "1px solid transparent",
            "&.Mui-focused": { borderColor: "primary.main" },
          }}
        />
        <RoleSwitch value={newRole} disabled={busy || full || !couch} label="What they may do" onChange={setNewRole} />
        <Button type="submit" size="small" variant="contained" disabled={busy || full || !typed || !couch} sx={{ ...pillButton, color: "#000" }}>
          Add
        </Button>
      </Box>
      <SettingsNote>
        {full
          ? `The couch is full! It seats ${couch.max}.`
          : "Add the email of their Google account. They sign in with it at livingroom.cloud and find this device under \"Shared with you\". Viewers can watch and listen; admins can change things too, so save that seat for people you trust."}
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
  const live = useRef(true);

  const refresh = useCallback(async () => {
    try {
      const next = await fetchRemote();
      if (live.current) setStatus(next);
    } catch {
      // The dashboard already says when the server cannot be reached.
    }
  }, []);

  useEffect(() => {
    live.current = true;
    refresh();
    return () => {
      live.current = false;
    };
  }, [refresh]);

  useEffect(() => {
    const timer = setInterval(refresh, pairing ? POLL_WAITING_MS : POLL_MS);
    return () => clearInterval(timer);
  }, [refresh, pairing]);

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
      if (live.current) setError(err?.message || "That did not work");
    } finally {
      if (live.current) setBusy(false);
    }
  };

  const setEnabled = (on) =>
    run(async () => {
      const next = await setRemoteEnabled(on);
      if (live.current) setStatus(next);
    });

  const getCode = () =>
    run(async () => {
      const next = await requestPairing();
      if (live.current) setPairing({ ...next, until: Date.now() + (Number(next.expiresIn) || 600) * 1000 });
    });

  const doUnlink = () =>
    run(async () => {
      const next = await unlinkRemote();
      if (live.current) setStatus(next);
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
          <Button size="small" onClick={unlink} disabled={busy} sx={{ ...pillButton, color: "error.main" }}>
            Unlink
          </Button>
        </SettingsRow>
        {status?.url ? (
          <SettingsRow icon={<LinkRoundedIcon />} label="Address from outside" detail={plainAddress(status.url)} mono>
            <CopyButton text={status.url} />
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
              sx={{ ...pillButton, color: "#000" }}
            >
              Get a code
            </Button>
          </SettingsRow>
        )}
      </Collapse>

      {error ? <SettingsNote tone="error">{error}</SettingsNote> : null}

      <Dialog open={Boolean(confirm)} onClose={() => setConfirm(null)}>
        <DialogTitle>{confirm === "unlink" ? "Unlink this device?" : "Turn off remote access?"}</DialogTitle>
        <DialogContent>
          <Typography variant="body2">
            {confirm === "unlink"
              ? "You're visiting through livingroom.cloud, so unlinking signs you out of this device, and everyone on the couch loses access too. Linking it again takes a code from its Settings, at home."
              : "You're visiting through livingroom.cloud, so this ends your visit, and everyone on the couch's too. To turn it back on, you'll need to be home, on the same Wi-Fi as the device."}
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirm(null)} sx={{ textTransform: "none" }}>
            {confirm === "unlink" ? "Keep it linked" : "Keep it on"}
          </Button>
          <Button color="error" onClick={confirmed} sx={{ textTransform: "none" }}>
            {confirm === "unlink" ? "Unlink" : "Turn it off"}
          </Button>
        </DialogActions>
      </Dialog>
    </SettingsSection>
  );
}
