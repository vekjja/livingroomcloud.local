import React, { useEffect, useRef, useState } from "react";
import {
  Box,
  Button,
  CircularProgress,
  Collapse,
  IconButton,
  InputAdornment,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from "@mui/material";
import LockIcon from "@mui/icons-material/Lock";
import VisibilityIcon from "@mui/icons-material/Visibility";
import VisibilityOffIcon from "@mui/icons-material/VisibilityOff";
import InfoCard from "../common/InfoCard";
import { SECTIONS } from "../common/SectionTitle";
import { fetchWifi, joinWifi, scanWifi, startAccessPoint } from "../../utils/wifi";

export default function WifiCard() {
  const [current, setCurrent] = useState(null);
  const [mode, setMode] = useState("down");
  const [ap, setAp] = useState(null);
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
    setMode(body?.mode || (body?.connected ? "client" : "down"));
    setAp(body?.ap || null);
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
    setError("");
    setNotice("");
  };

  const chooseManual = () => {
    setManual(true);
    setSsid("");
    setPassword("");
    setError("");
    setNotice("");
  };

  const watchForSwitch = () => {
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
        setNotice("Still sharing this access point. That network did not connect. Check the name and password.");
      }
    }, 2000);
  };

  const join = async () => {
    const name = ssid.trim();
    if (!name) return;
    await connect(name, password);
  };

  const connect = async (name, secret) => {
    if (!name) return;
    setSsid(name);
    setJoining(true);
    setError("");
    setNotice("");
    const wasAp = mode === "ap";
    try {
      const body = await joinWifi(name, secret);
      if (body?.switching) {
        setNotice("The player is joining that network. This page disconnects while the radio switches. Open Living Room Cloud again on your home Wi-Fi. If that network does not come up, reconnect to this access point and try again.");
        watchForSwitch();
        return;
      }
      applyStatus(body);
      setSsid("");
      setPassword("");
      setNetworks([]);
      setJoining(false);
    } catch (err) {
      setJoining(false);
      if (wasAp) {
        setNotice("The player is joining that network. This page may disconnect. Open Living Room Cloud on your home Wi-Fi if it comes up. If it does not, reconnect to this access point and try again.");
        watchForSwitch();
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

  const known = networks.find((network) => network.ssid === ssid.trim());
  const needsPassword = known ? Boolean(known.security) : false;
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

  return (
    <InfoCard {...SECTIONS.wifi} gridSize={{ xs: 12 }}>
      <Box>
        <Typography variant="caption" color="text.secondary" sx={{ letterSpacing: 0.4, textTransform: "uppercase" }}>
          {mode === "ap" ? "Sharing" : "Connected"}
        </Typography>
        <Typography variant="body1">{connectedName}</Typography>
        {mode === "client" && current?.signal ? (
          <Typography variant="caption" color="text.secondary">
            Signal {current.signal}%
          </Typography>
        ) : null}
        {mode === "ap" ? (
          <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
            {ap?.secured ? "Password required" : "Open network"}
            {apAddress ? ` · ${apAddress}` : ""}
          </Typography>
        ) : null}
      </Box>

      <ToggleButtonGroup
        exclusive
        fullWidth
        size="small"
        value={intent}
        onChange={(_, value) => {
          if (!value) return;
          setIntent(value);
          setError("");
          setNotice("");
        }}
        sx={{ "& .MuiToggleButton-root": { textTransform: "none", py: 1 } }}
      >
        <ToggleButton value="join">Join a network</ToggleButton>
        <ToggleButton value="ap">Access point</ToggleButton>
      </ToggleButtonGroup>

      {error ? (
        <Typography variant="body2" color="error.main">
          {error}
        </Typography>
      ) : null}
      {notice ? (
        <Typography variant="body2" color="text.secondary">
          {notice}
        </Typography>
      ) : null}

      <Collapse in={intent === "join"} unmountOnExit>
        <Box sx={{ display: "flex", flexDirection: "column", gap: 1.5 }}>
          <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 1 }}>
            <Button size="small" onClick={chooseManual} disabled={joining || starting}>
              Enter a network name
            </Button>
            <Button size="small" variant="outlined" onClick={search} disabled={searching || joining || starting}>
              {searching ? "Searching" : "Search"}
            </Button>
          </Box>
          {mode === "ap" ? (
            <Typography variant="caption" color="text.secondary">
              Search may be unavailable while the access point is on. Enter the network name instead.
            </Typography>
          ) : null}
          {searching ? (
            <Box sx={{ display: "flex", justifyContent: "center", py: 1 }}>
              <CircularProgress size={22} />
            </Box>
          ) : null}
          {networks.length > 0 ? (
            <Box sx={{ maxHeight: 280, overflowY: "auto" }}>
              {networks.map((network) => {
                const selected = !manual && ssid === network.ssid;
                return (
                  <Box
                    key={network.ssid}
                    onClick={() => choose(network)}
                    sx={{
                      display: "flex",
                      alignItems: "center",
                      gap: 1,
                      px: 1,
                      py: 0.75,
                      borderRadius: 1,
                      cursor: network.active ? "default" : "pointer",
                      bgcolor: selected ? "action.selected" : "transparent",
                      "&:hover": network.active ? undefined : { bgcolor: "action.hover" },
                    }}
                  >
                    <Box sx={{ flex: "1 1 auto", minWidth: 0 }}>
                      <Typography noWrap>{network.ssid}</Typography>
                      <Typography variant="caption" color="text.secondary">
                        {network.active ? "Connected" : network.security || "Open"}
                      </Typography>
                    </Box>
                    {network.security ? <LockIcon fontSize="small" color="action" /> : null}
                    <Typography variant="caption" color="text.secondary" sx={{ minWidth: 36, textAlign: "right" }}>
                      {network.signal}%
                    </Typography>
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
                <Typography variant="body2">{ssid}</Typography>
              )}
              {manual || needsPassword
                ? passwordField(
                    "Password",
                    password,
                    setPassword,
                    showPassword,
                    () => setShowPassword((current) => !current)
                  )
                : null}
              <Box sx={{ display: "flex", justifyContent: "flex-end" }}>
                <Button
                  variant="contained"
                  size="small"
                  onClick={join}
                  disabled={joining || starting || !ssid.trim() || (needsPassword && !password)}
                >
                  {joining ? "Joining" : "Join"}
                </Button>
              </Box>
            </Box>
          </Collapse>
        </Box>
      </Collapse>

      <Collapse in={intent === "ap"} unmountOnExit>
        <Box sx={{ display: "flex", flexDirection: "column", gap: 1.5 }}>
          <Typography variant="body2" color="text.secondary">
            Share {profile?.ssid || "Living Room Cloud"}
            {profile?.address ? ` at http://${profile.address}` : ""}. Leave the password empty for an open network.
          </Typography>
          {passwordField(
            "Access point password",
            apPassword,
            setApPassword,
            showApPassword,
            () => setShowApPassword((current) => !current)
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
            >
              {starting ? "Starting" : mode === "ap" ? "Update access point" : "Start access point"}
            </Button>
          </Box>
        </Box>
      </Collapse>
    </InfoCard>
  );
}
