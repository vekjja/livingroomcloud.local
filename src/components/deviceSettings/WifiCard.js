import React, { useEffect, useRef, useState } from "react";
import {
  Box,
  Button,
  CircularProgress,
  Collapse,
  IconButton,
  InputAdornment,
  TextField,
  Typography,
} from "@mui/material";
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
import VisibilityIcon from "@mui/icons-material/Visibility";
import VisibilityOffIcon from "@mui/icons-material/VisibilityOff";
import { MUTED, SettingsNote, SettingsRow, SettingsSection } from "./settingsUi";
import { fetchWifi, joinWifi, scanWifi, startAccessPoint } from "../../utils/wifi";

export default function WifiCard() {
  const [current, setCurrent] = useState(null);
  const [mode, setMode] = useState("down");
  const [loaded, setLoaded] = useState(false);
  const [ap, setAp] = useState(null);
  const [fallback, setFallback] = useState(false);
  // Networks the player already has a password for.
  const [saved, setSaved] = useState([]);
  const [newPassword, setNewPassword] = useState(false);
  const [networks, setNetworks] = useState([]);
  const [searching, setSearching] = useState(false);
  const [joining, setJoining] = useState(false);
  const [intent, setIntent] = useState("");
  const [manual, setManual] = useState(false);
  const [ssid, setSsid] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [profile, setProfile] = useState(null);
  const [apPassword, setApPassword] = useState("");
  const [showApPassword, setShowApPassword] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const pollRef = useRef(null);

  const applyStatus = (body) => {
    setLoaded(true);
    setMode(body?.mode || (body?.connected ? "client" : "down"));
    setAp(body?.ap || null);
    setFallback(Boolean(body?.fallback));
    setSaved(Array.isArray(body?.saved) ? body.saved : []);
    setProfile(body?.profile || null);
    setCurrent(body?.connected ? body.network : null);
  };

  const refresh = async () => {
    const body = await fetchWifi();
    applyStatus(body);
    return body;
  };

  useEffect(() => {
    refresh().catch((err) => {
      setLoaded(true);
      setError(err?.message || "Could not read the Wi-Fi connection");
    });
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, []);

  const search = async () => {
    setSearching(true);
    setError("");
    setNotice("");
    try {
      setNetworks(await scanWifi());
    } catch (err) {
      setError(err?.message || "Could not search for Wi-Fi networks");
    } finally {
      setSearching(false);
    }
  };

  const choose = (network) => {
    if (network.active) return;
    setManual(false);
    setSsid(network.ssid);
    setPassword("");
    setNewPassword(false);
    setError("");
    setNotice("");
  };

  const chooseManual = () => {
    setManual(true);
    setSsid("");
    setPassword("");
    setNewPassword(false);
    setError("");
    setNotice("");
  };

  const watchForSwitch = (name) => {
    if (pollRef.current) clearInterval(pollRef.current);
    const started = Date.now();
    pollRef.current = setInterval(async () => {
      try {
        const body = await refresh();
        if (body.mode !== "ap") {
          clearInterval(pollRef.current);
          pollRef.current = null;
          setJoining(false);
          setNotice("Joined the network.");
          setSsid("");
          setPassword("");
          setNewPassword(false);
          setNetworks([]);
          return;
        }
      } catch {
        // The radio is switching, so this page can lose the player for a moment.
      }
      if (Date.now() - started > 35000) {
        clearInterval(pollRef.current);
        pollRef.current = null;
        setJoining(false);
        if (saved.includes(name)) {
          // The saved password did not work, so ask for the current one.
          setNewPassword(true);
          setNotice("Still sharing this access point. That network did not connect. If its password changed, enter the new one.");
          return;
        }
        setNotice("Still sharing this access point. That network did not connect. Check the name and password.");
      }
    }, 2000);
  };

  const join = async () => {
    const name = ssid.trim();
    if (!name) return;
    // A typed name that the search did not find is a hidden network.
    const hidden = manual && !networks.some((network) => network.ssid === name);
    // A saved network joins with the password the player already has.
    await connect(name, askPassword ? password : "", hidden);
  };

  const connect = async (name, secret, hidden = false) => {
    if (!name) return;
    setSsid(name);
    setJoining(true);
    setError("");
    setNotice("");
    const wasAp = mode === "ap";
    try {
      const body = await joinWifi(name, secret, hidden);
      if (body?.switching) {
        setNotice("The player is joining that network. This page disconnects while the radio switches. Open Living Room Cloud again on your home Wi-Fi. If that network does not come up, reconnect to this access point and try again.");
        watchForSwitch(name);
        return;
      }
      applyStatus(body);
      setSsid("");
      setPassword("");
      setNewPassword(false);
      setNetworks([]);
      setJoining(false);
    } catch (err) {
      setJoining(false);
      if (wasAp) {
        setNotice("The player is joining that network. This page may disconnect. Open Living Room Cloud on your home Wi-Fi if it comes up. If it does not, reconnect to this access point and try again.");
        watchForSwitch(name);
        return;
      }
      if (saved.includes(name) && !secret) {
        // The saved password did not work, so ask for the current one.
        setNewPassword(true);
        setError("Could not join that network. If its password changed, enter the new one.");
        return;
      }
      setError(err?.message || "Could not join that network");
    }
  };

  const watchForAccessPoint = () => {
    if (pollRef.current) clearInterval(pollRef.current);
    const started = Date.now();
    pollRef.current = setInterval(async () => {
      try {
        const body = await refresh();
        if (body.mode === "ap") {
          clearInterval(pollRef.current);
          pollRef.current = null;
          setStarting(false);
          setApPassword("");
          setNotice("Sharing the access point.");
          return;
        }
      } catch {
        // The radio is switching, so this page can lose the player for a moment.
      }
      if (Date.now() - started > 20000) {
        clearInterval(pollRef.current);
        pollRef.current = null;
        setStarting(false);
      }
    }, 2000);
  };

  const share = async () => {
    if (apPassword.length > 0 && (apPassword.length < 8 || apPassword.length > 63)) {
      setError("Use 8 to 63 characters, or leave the access point password empty.");
      return;
    }
    setStarting(true);
    setError("");
    setNotice("");
    const name = profile?.ssid || "Living Room Cloud";
    const place = profile?.address ? `http://${profile.address}` : "the player";
    try {
      const body = await startAccessPoint(apPassword);
      if (body?.switching) {
        setNotice(
          `The player is starting ${name}. This page disconnects while the radio switches. Join ${name}${
            apPassword ? " with the password you entered" : ""
          } and open ${place}.`
        );
        watchForAccessPoint();
        return;
      }
      applyStatus(body);
      setApPassword("");
      setStarting(false);
    } catch (err) {
      setStarting(false);
      setError(err?.message || "Could not start the access point");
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
  const showJoinFields = Boolean(ssid) || manual;

  const passwordField = (label, value, onChange, shown, onToggle) => (
    <TextField
      size="small"
      fullWidth
      type={shown ? "text" : "password"}
      label={label}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      disabled={joining || starting}
      InputProps={{
        endAdornment: (
          <InputAdornment position="end">
            <IconButton
              aria-label={shown ? "Hide password" : "Show password"}
              onClick={onToggle}
              edge="end"
              size="small"
              disabled={joining || starting}
            >
              {shown ? <VisibilityOffIcon /> : <VisibilityIcon />}
            </IconButton>
          </InputAdornment>
        ),
      }}
    />
  );

  const signal = Number(current?.signal) || 0;
  const SignalIcon =
    !loaded
      ? WifiRoundedIcon
      : mode === "ap"
      ? WifiTetheringRoundedIcon
      : !current?.ssid
      ? WifiOffRoundedIcon
      : signal >= 75
      ? SignalWifi4BarRoundedIcon
      : signal >= 50
      ? NetworkWifi3BarRoundedIcon
      : signal >= 25
      ? NetworkWifi2BarRoundedIcon
      : NetworkWifi1BarRoundedIcon;
  const statusDetail =
    mode === "ap"
      ? `${ap?.secured ? "Password required" : "Open network"}${apAddress ? ` · ${apAddress}` : ""}`
      : current?.ssid
      ? `Connected${signal ? ` · ${signal}% signal` : ""}`
      : "Not connected";

  const toggle = (value) => {
    setIntent((now) => (now === value ? "" : value));
    setError("");
    setNotice("");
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
      <SettingsRow
        icon={<WifiFindRoundedIcon />}
        label="Join another network"
        detail="Search nearby networks or enter one by name"
        onClick={() => toggle("join")}
        selected={intent === "join"}
      >
        <ChevronRightRoundedIcon sx={{ color: MUTED, transform: intent === "join" ? "rotate(90deg)" : "none", transition: "transform 160ms ease" }} />
      </SettingsRow>
      <Collapse in={intent === "join"} unmountOnExit>
        <Box sx={{ display: "flex", flexDirection: "column", gap: 1.5, px: 2, py: 1.5, textAlign: "left" }}>
          <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 1 }}>
            <Button size="small" onClick={chooseManual} disabled={joining || starting} sx={{ textTransform: "none" }}>
              Enter a network name
            </Button>
            <Button
              size="small"
              variant="outlined"
              startIcon={searching ? <CircularProgress size={14} /> : <RefreshRoundedIcon />}
              onClick={search}
              disabled={searching || joining || starting}
              sx={{ textTransform: "none", borderRadius: 5 }}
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
            <Box sx={{ maxHeight: 280, overflowY: "auto", borderRadius: 1.5, bgcolor: "rgba(0,0,0,0.2)" }}>
              {rows.map((network) => {
                const selected = !manual && ssid === network.ssid;
                const strength = Number(network.signal) || 0;
                const remembered = saved.includes(network.ssid);
                const Bars = network.remembered
                  ? WifiRoundedIcon
                  : strength >= 75
                    ? SignalWifi4BarRoundedIcon
                    : strength >= 50
                    ? NetworkWifi3BarRoundedIcon
                    : strength >= 25
                    ? NetworkWifi2BarRoundedIcon
                    : NetworkWifi1BarRoundedIcon;
                return (
                  <Box
                    key={network.ssid}
                    onClick={() => choose(network)}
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
          <Collapse in={showJoinFields} unmountOnExit>
            <Box sx={{ display: "flex", flexDirection: "column", gap: 1.5 }}>
              {manual ? (
                <TextField
                  size="small"
                  fullWidth
                  label="Network name"
                  value={ssid}
                  onChange={(event) => setSsid(event.target.value)}
                  disabled={joining || starting}
                  autoFocus
                />
              ) : (
                <Typography sx={{ fontWeight: 600 }}>{ssid}</Typography>
              )}
              {askPassword
                ? passwordField("Password", password, setPassword, showPassword, () => setShowPassword((now) => !now))
                : null}
              {isSaved && !newPassword ? (
                <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1 }}>
                  <Typography sx={{ fontSize: "0.8125rem", color: MUTED }}>
                    Saved network. The player uses the password it has.
                  </Typography>
                  <Button
                    size="small"
                    onClick={() => setNewPassword(true)}
                    disabled={joining || starting}
                    sx={{ textTransform: "none", flexShrink: 0 }}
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
                  disabled={joining || starting || !chosen || passwordMissing}
                  sx={{ textTransform: "none", borderRadius: 5, color: "#000", fontWeight: 700, px: 2.5, boxShadow: "none" }}
                >
                  {joining ? "Joining" : "Join"}
                </Button>
              </Box>
            </Box>
          </Collapse>
        </Box>
      </Collapse>
      <SettingsRow
        icon={<WifiTetheringRoundedIcon />}
        label={mode === "ap" ? "Access point settings" : "Share as an access point"}
        detail={`Broadcast ${profile?.ssid || "Living Room Cloud"} so devices can connect directly`}
        onClick={() => toggle("ap")}
        selected={intent === "ap"}
      >
        <ChevronRightRoundedIcon sx={{ color: MUTED, transform: intent === "ap" ? "rotate(90deg)" : "none", transition: "transform 160ms ease" }} />
      </SettingsRow>
      <Collapse in={intent === "ap"} unmountOnExit>
        <Box sx={{ display: "flex", flexDirection: "column", gap: 1.5, px: 2, py: 1.5, textAlign: "left" }}>
          <Typography sx={{ fontSize: "0.8125rem", color: MUTED }}>
            Leave the password empty for an open network.
          </Typography>
          {passwordField("Access point password", apPassword, setApPassword, showApPassword, () =>
            setShowApPassword((now) => !now)
          )}
          {apPassword.length > 0 && (apPassword.length < 8 || apPassword.length > 63) ? (
            <Typography variant="caption" color="error.main">
              Use 8 to 63 characters
            </Typography>
          ) : null}
          <Box sx={{ display: "flex", justifyContent: "flex-end" }}>
            <Button
              variant="contained"
              size="small"
              onClick={share}
              disabled={starting || joining || (apPassword.length > 0 && (apPassword.length < 8 || apPassword.length > 63))}
              sx={{ textTransform: "none", borderRadius: 5, color: "#000", fontWeight: 700, px: 2.5, boxShadow: "none" }}
            >
              {starting ? "Starting" : mode === "ap" ? "Update access point" : "Start access point"}
            </Button>
          </Box>
        </Box>
      </Collapse>
      {mode === "ap" && fallback && !joining && !notice ? (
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
