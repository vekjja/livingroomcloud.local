/**
 * Remote access: reach this dashboard from outside the home network.
 *
 * Turning it on connects the device to livingroom.cloud. A code then links
 * it to an account there, and that account's owner can open the dashboard
 * from anywhere. The switch and the code only work from the device's own
 * network.
 */

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Box, Button, Collapse, IconButton, Link, Switch, Tooltip, Typography } from "@mui/material";
import CheckRoundedIcon from "@mui/icons-material/CheckRounded";
import ContentCopyRoundedIcon from "@mui/icons-material/ContentCopyRounded";
import PublicRoundedIcon from "@mui/icons-material/PublicRounded";
import LinkRoundedIcon from "@mui/icons-material/LinkRounded";
import PersonRoundedIcon from "@mui/icons-material/PersonRounded";
import QRCode from "qrcode";
import { MUTED, SettingsNote, SettingsRow, SettingsSection } from "./settingsUi";
import {
  fetchRemote,
  plainAddress,
  remoteSummary,
  requestPairing,
  setRemoteEnabled,
  unlinkRemote,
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

export default function RemoteAccessCard() {
  const [status, setStatus] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [pairing, setPairing] = useState(null);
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

  const toggle = () =>
    run(async () => {
      const next = await setRemoteEnabled(!status?.enabled);
      if (live.current) setStatus(next);
    });

  const getCode = () =>
    run(async () => {
      const next = await requestPairing();
      if (live.current) setPairing({ ...next, until: Date.now() + (Number(next.expiresIn) || 600) * 1000 });
    });

  const unlink = () =>
    run(async () => {
      const next = await unlinkRemote();
      if (live.current) setStatus(next);
    });

  const clearPairing = useCallback(() => setPairing(null), []);

  const enabled = Boolean(status?.enabled);
  const online = enabled && status?.state === "online";
  // Someone looking at this from outside cannot change it: they could lock
  // the owner out, or hand the device to another account.
  const outside = Boolean(status?.viaRelay);

  return (
    <SettingsSection
      title="Remote access"
      description="Open this dashboard from anywhere by signing in at livingroom.cloud."
    >
      <SettingsRow
        icon={<PublicRoundedIcon />}
        label="Reach this device from outside your network"
        detail={remoteSummary(status)}
        onClick={status && !outside && !busy ? toggle : undefined}
      >
        <Switch
          checked={enabled}
          disabled={!status || outside || busy}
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
          {outside ? null : (
            <Button size="small" onClick={unlink} disabled={busy} sx={{ ...pillButton, color: "error.main" }}>
              Unlink
            </Button>
          )}
        </SettingsRow>
        {status?.url ? (
          <SettingsRow icon={<LinkRoundedIcon />} label="Address from outside" detail={plainAddress(status.url)} mono>
            <CopyButton text={status.url} />
          </SettingsRow>
        ) : null}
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

      {outside ? (
        <SettingsNote>
          You are viewing this from outside your network. Remote access can only be changed from the device's own
          network.
        </SettingsNote>
      ) : null}
      {error ? <SettingsNote tone="error">{error}</SettingsNote> : null}
    </SettingsSection>
  );
}
