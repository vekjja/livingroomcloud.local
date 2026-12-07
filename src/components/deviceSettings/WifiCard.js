import React, { useEffect, useRef, useState } from "react";
import { Box, Button, CircularProgress, Collapse, TextField, Typography } from "@mui/material";
import ChevronRightRoundedIcon from "@mui/icons-material/ChevronRightRounded";
import NetworkWifi1BarRoundedIcon from "@mui/icons-material/NetworkWifi1BarRounded";
import NetworkWifi2BarRoundedIcon from "@mui/icons-material/NetworkWifi2BarRounded";
import NetworkWifi3BarRoundedIcon from "@mui/icons-material/NetworkWifi3BarRounded";
import RefreshRoundedIcon from "@mui/icons-material/RefreshRounded";
import SignalWifi4BarRoundedIcon from "@mui/icons-material/SignalWifi4BarRounded";
import WifiFindRoundedIcon from "@mui/icons-material/WifiFindRounded";
import WifiOffRoundedIcon from "@mui/icons-material/WifiOffRounded";
import WifiRoundedIcon from "@mui/icons-material/WifiRounded";
import WifiTetheringRoundedIcon from "@mui/icons-material/WifiTetheringRounded";
import LockIcon from "@mui/icons-material/Lock";
import { MUTED } from "../../theme/colors";
import { primaryPillSx, scrollbarSx } from "../common/controls";
import { PasswordField, SettingsNote, SettingsRow, SettingsSection } from "./settingsUi";
import { fetchWifi, joinWifi, scanWifi, startAccessPoint } from "../../utils/wifi";

// How long the radio gets to switch before it is taken to have failed.
const JOIN_LIMIT_MS = 35000;
const SHARE_LIMIT_MS = 20000;

function signalIcon(signal) {
  const strength = Number(signal) || 0;
  if (strength >= 75) return SignalWifi4BarRoundedIcon;
  if (strength >= 50) return NetworkWifi3BarRoundedIcon;
  return strength >= 25 ? NetworkWifi2BarRoundedIcon : NetworkWifi1BarRoundedIcon;
}

function StatusDot({ on }) {
  return (
    <Box
      sx={{
        width: 10,
        height: 10,
        borderRadius: "50%",
        bgcolor: on ? "success.main" : "rgba(255,255,255,0.3)",
        boxShadow: on ? "0 0 0 4px rgba(23, 235, 157, 0.15)" : "none",
      }}
    />
  );
}

function OpenRow({ open, ...row }) {
  return (
    <SettingsRow selected={open} {...row}>
      <ChevronRightRoundedIcon sx={{ color: MUTED, transform: open ? "rotate(90deg)" : "none", transition: "transform 160ms ease" }} />
    </SettingsRow>
  );
}

export default function WifiCard() {
  // What the device says of its Wi-Fi, or null until it has.
  const [status, setStatus] = useState(null);
  const [networks, setNetworks] = useState([]);
  const [searching, setSearching] = useState(false);
  const [joining, setJoining] = useState(false);
  const [starting, setStarting] = useState(false);
  // The part that is open: "join", "ap", or "" for neither.
  const [intent, setIntent] = useState("");
  // The network to join: typed by name when `manual`.
  const [manual, setManual] = useState(false);
  const [ssid, setSsid] = useState("");
  const [password, setPassword] = useState("");
  const [newPassword, setNewPassword] = useState(false);
  const [apPassword, setApPassword] = useState("");
  const [shown, setShown] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const waitRef = useRef(0);

  const loaded = Boolean(status);
  const mode = status?.mode || (status?.connected ? "client" : "down");
  const current = status?.connected ? status.network : null;
  const ap = status?.ap;
  const profile = status?.profile;
  // Networks the player already has a password for.
  const saved = Array.isArray(status?.saved) ? status.saved : [];
  const busy = joining || starting;

  const say = ({ error: wrong = "", notice: news = "" } = {}) => {
    setError(wrong);
    setNotice(news);
  };

  useEffect(() => {
    fetchWifi().then(setStatus, (err) => {
      setStatus({});
      setError(err.message);
    });
    return () => clearTimeout(waitRef.current);
  }, []);

  const search = async () => {
    setSearching(true);
    say();
    try {
      setNetworks(await scanWifi());
    } catch (err) {
      setError(err.message);
    } finally {
      setSearching(false);
    }
  };

  const pick = (name, typed) => {
    setManual(typed);
    setSsid(name);
    setPassword("");
    setNewPassword(false);
    say();
  };

  const joined = () => {
    pick("", false);
    setNetworks([]);
    setJoining(false);
  };

  // waitFor looks again every two seconds until `arrived` is true of the
  // status, or `limit` has passed. The radio is switching meanwhile, so this
  // page can lose the player for a moment.
  const waitFor = (arrived, limit, onArrival, onTimeout) => {
    clearTimeout(waitRef.current);
    const started = Date.now();
    const look = async () => {
      try {
        const next = await fetchWifi();
        setStatus(next);
        if (arrived(next)) {
          onArrival();
          return;
        }
      } catch {
        // Ask again.
      }
      if (Date.now() - started > limit) onTimeout();
      else waitRef.current = setTimeout(look, 2000);
    };
    waitRef.current = setTimeout(look, 2000);
  };

  const waitForJoin = (name) =>
    waitFor(
      (next) => next.mode !== "ap",
      JOIN_LIMIT_MS,
      () => {
        joined();
        setNotice("Joined the network.");
      },
      () => {
        setJoining(false);
        // The saved password did not work, so ask for the current one.
        if (saved.includes(name)) setNewPassword(true);
        setNotice(
          `Still sharing this access point. That network did not connect. ${
            saved.includes(name) ? "If its password changed, enter the new one." : "Check the name and password."
          }`
        );
      }
    );

  const join = async () => {
    const name = ssid.trim();
    if (!name) return;
    // A typed name that the search did not find is a hidden network.
    const hidden = manual && !networks.some((network) => network.ssid === name);
    // A saved network joins with the password the player already has.
    const secret = askPassword ? password : "";
    setSsid(name);
    setJoining(true);
    say();
    try {
      const next = await joinWifi(name, secret, hidden);
      if (next.switching) {
        setNotice("The player is joining that network. This page disconnects while the radio switches. Open Living Room Cloud again on your home Wi-Fi. If that network does not come up, reconnect to this access point and try again.");
        waitForJoin(name);
        return;
      }
      setStatus(next);
      joined();
    } catch (err) {
      if (mode === "ap") {
        setNotice("The player is joining that network. This page may disconnect. Open Living Room Cloud on your home Wi-Fi if it comes up. If it does not, reconnect to this access point and try again.");
        waitForJoin(name);
        return;
      }
      setJoining(false);
      if (saved.includes(name) && !secret) {
        // The saved password did not work, so ask for the current one.
        setNewPassword(true);
        setError("Could not join that network. If its password changed, enter the new one.");
        return;
      }
      setError(err.message);
    }
  };

  const share = async () => {
    setStarting(true);
    say();
    const name = profile?.ssid || "Living Room Cloud";
    const place = profile?.address ? `http://${profile.address}` : "the player";
    try {
      const next = await startAccessPoint(apPassword);
      if (next.switching) {
        setNotice(
          `The player is starting ${name}. This page disconnects while the radio switches. Join ${name}${
            apPassword ? " with the password you entered" : ""
          } and open ${place}.`
        );
        waitFor(
          (status) => status.mode === "ap",
          SHARE_LIMIT_MS,
          () => {
            setStarting(false);
            setApPassword("");
            setNotice("Sharing the access point.");
          },
          () => setStarting(false)
        );
        return;
      }
      setStatus(next);
      setApPassword("");
      setStarting(false);
    } catch (err) {
      setStarting(false);
      setError(err.message);
    }
  };

  const chosen = ssid.trim();
  const known = networks.find((network) => network.ssid === chosen);
  const secured = known ? Boolean(known.security) : false;
  const isSaved = saved.includes(chosen);
  // A saved network is not asked for its password again, unless the person
  // wants to give a new one or the saved one just failed.
  const askPassword = newPassword || (!isSaved && (manual || secured));
  const passwordMissing = (newPassword || (secured && !isSaved)) && !password;
  // Before a search, the saved networks are offered so one can be rejoined
  // in a tap. That matters on the access point, where a search may not work.
  const rows =
    networks.length > 0
      ? networks
      : saved.filter((name) => name !== current?.ssid).map((name) => ({ ssid: name, remembered: true }));
  const connectedName = mode === "ap" ? ap?.ssid || "Access point" : current?.ssid || "Not connected";
  const apAddress = ap?.address ? `http://${ap.address}` : "";
  const apPasswordWrong = apPassword.length > 0 && (apPassword.length < 8 || apPassword.length > 63);
  const signal = Number(current?.signal) || 0;
  const SignalIcon = !loaded
    ? WifiRoundedIcon
    : mode === "ap"
    ? WifiTetheringRoundedIcon
    : current?.ssid
    ? signalIcon(signal)
    : WifiOffRoundedIcon;
  const statusDetail =
    mode === "ap"
      ? `${ap?.secured ? "Password required" : "Open network"}${apAddress ? ` · ${apAddress}` : ""}`
      : current?.ssid
      ? `Connected${signal ? ` · ${signal}% signal` : ""}`
      : "Pick a network below to go wireless";

  const toggle = (value) => {
    setIntent(intent === value ? "" : value);
    say();
  };

  return (
    <SettingsSection title="Wi-Fi">
      <SettingsRow
        icon={<SignalIcon />}
        label={loaded ? connectedName : "Checking Wi-Fi…"}
        detail={loaded ? (mode === "ap" ? `Sharing as an access point · ${statusDetail}` : statusDetail) : ""}
      >
        {loaded ? <StatusDot on={mode === "ap" || Boolean(current?.ssid)} /> : <CircularProgress size={14} />}
      </SettingsRow>
      <OpenRow
        icon={<WifiFindRoundedIcon />}
        label="Join another network"
        detail="Search nearby networks or enter one by name"
        onClick={() => toggle("join")}
        open={intent === "join"}
      />
      <Collapse in={intent === "join"} unmountOnExit>
        <Box sx={{ display: "flex", flexDirection: "column", gap: 1.5, px: 2, py: 1.5 }}>
          <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 1 }}>
            <Button size="small" onClick={() => pick("", true)} disabled={busy}>
              Enter a network name
            </Button>
            <Button
              size="small"
              variant="outlined"
              startIcon={searching ? <CircularProgress size={14} /> : <RefreshRoundedIcon />}
              onClick={search}
              disabled={searching || busy}
              sx={{ borderRadius: 5 }}
            >
              {searching ? "Searching" : networks.length ? "Search again" : "Search"}
            </Button>
          </Box>
          {mode === "ap" ? (
            <Typography variant="caption" sx={{ color: MUTED }}>
              Search may be unavailable while the access point is on. Enter the network name instead.
            </Typography>
          ) : null}
          {rows.length > 0 ? (
            <Box sx={{ maxHeight: 280, overflowY: "auto", borderRadius: 1.5, bgcolor: "rgba(0,0,0,0.2)", ...scrollbarSx }}>
              {rows.map((network) => {
                const selected = !manual && ssid === network.ssid;
                const remembered = saved.includes(network.ssid);
                const Bars = network.remembered ? WifiRoundedIcon : signalIcon(network.signal);
                return (
                  <Box
                    key={network.ssid}
                    onClick={network.active ? undefined : () => pick(network.ssid, false)}
                    sx={{
                      display: "flex",
                      alignItems: "center",
                      gap: 1.25,
                      px: 1.5,
                      py: 1,
                      cursor: network.active ? "default" : "pointer",
                      bgcolor: selected ? "action.selected" : "transparent",
                      "&:hover": network.active ? undefined : { bgcolor: "action.hover" },
                    }}
                  >
                    <Bars sx={{ fontSize: 20, color: network.active ? "primary.main" : MUTED }} />
                    <Box sx={{ flex: "1 1 auto", minWidth: 0 }}>
                      <Typography noWrap sx={{ fontSize: "0.9375rem" }}>{network.ssid}</Typography>
                      <Typography sx={{ fontSize: "0.75rem", color: MUTED }}>
                        {network.active
                          ? "Connected"
                          : network.remembered
                          ? "Saved"
                          : `${remembered ? "Saved · " : ""}${network.security || "Open"}`}
                      </Typography>
                    </Box>
                    {network.security ? <LockIcon sx={{ fontSize: 16, color: MUTED }} /> : null}
                  </Box>
                );
              })}
            </Box>
          ) : null}
          <Collapse in={Boolean(ssid) || manual} unmountOnExit>
            <Box sx={{ display: "flex", flexDirection: "column", gap: 1.5 }}>
              {manual ? (
                <TextField
                  size="small"
                  fullWidth
                  label="Network name"
                  value={ssid}
                  onChange={(event) => setSsid(event.target.value)}
                  disabled={busy}
                  autoFocus
                />
              ) : (
                <Typography sx={{ fontWeight: 600 }}>{ssid}</Typography>
              )}
              {askPassword ? (
                <PasswordField
                  label="Password"
                  value={password}
                  onChange={setPassword}
                  shown={shown}
                  onToggle={() => setShown(!shown)}
                  disabled={busy}
                />
              ) : null}
              {isSaved && !newPassword ? (
                <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1 }}>
                  <Typography sx={{ fontSize: "0.8125rem", color: MUTED }}>
                    Saved network. The player uses the password it has.
                  </Typography>
                  <Button
                    size="small"
                    onClick={() => setNewPassword(true)}
                    disabled={busy}
                    sx={{ flexShrink: 0 }}
                  >
                    Use another password
                  </Button>
                </Box>
              ) : null}
              <Box sx={{ display: "flex", justifyContent: "flex-end" }}>
                <Button
                  variant="contained"
                  size="small"
                  onClick={join}
                  disabled={busy || !chosen || passwordMissing}
                  sx={primaryPillSx}
                >
                  {joining ? "Joining" : "Join"}
                </Button>
              </Box>
            </Box>
          </Collapse>
        </Box>
      </Collapse>
      <OpenRow
        icon={<WifiTetheringRoundedIcon />}
        label={mode === "ap" ? "Access point settings" : "Share as an access point"}
        detail={`Broadcast ${profile?.ssid || "Living Room Cloud"} so devices can connect directly`}
        onClick={() => toggle("ap")}
        open={intent === "ap"}
      />
      <Collapse in={intent === "ap"} unmountOnExit>
        <Box sx={{ display: "flex", flexDirection: "column", gap: 1.5, px: 2, py: 1.5 }}>
          <Typography sx={{ fontSize: "0.8125rem", color: MUTED }}>
            Leave the password empty for an open network.
          </Typography>
          <PasswordField
            label="Access point password"
            value={apPassword}
            onChange={setApPassword}
            shown={shown}
            onToggle={() => setShown(!shown)}
            disabled={busy}
          />
          {apPasswordWrong ? (
            <Typography variant="caption" color="error.main">
              Use 8 to 63 characters
            </Typography>
          ) : null}
          <Box sx={{ display: "flex", justifyContent: "flex-end" }}>
            <Button
              variant="contained"
              size="small"
              onClick={share}
              disabled={busy || apPasswordWrong}
              sx={primaryPillSx}
            >
              {starting ? "Starting" : mode === "ap" ? "Update access point" : "Start access point"}
            </Button>
          </Box>
        </Box>
      </Collapse>
      {mode === "ap" && status.fallback && !joining && !notice ? (
        <SettingsNote>
          No saved network could be joined, so the player is sharing this access point. It goes back to a saved
          network by itself once one is in range and no one is connected here.
        </SettingsNote>
      ) : null}
      {error ? <SettingsNote tone="error">{error}</SettingsNote> : null}
      {notice ? <SettingsNote>{notice}</SettingsNote> : null}
    </SettingsSection>
  );
}
