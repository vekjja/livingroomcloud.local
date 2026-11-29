import React, { useEffect, useRef, useState } from "react";
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  IconButton,
  InputAdornment,
  TextField,
  Typography,
} from "@mui/material";
import LockIcon from "@mui/icons-material/Lock";
import VisibilityIcon from "@mui/icons-material/Visibility";
import VisibilityOffIcon from "@mui/icons-material/VisibilityOff";
import InfoCard from "../common/InfoCard";
import InfoRow from "../common/InfoRow";
import { SECTIONS } from "../common/SectionTitle";
import { fetchWifi, joinWifi, scanWifi, startAccessPoint } from "../../utils/wifi";

export default function WifiCard() {
  const [current, setCurrent] = useState(null);
  const [mode, setMode] = useState("down");
  const [ap, setAp] = useState(null);
  const [networks, setNetworks] = useState([]);
  const [searching, setSearching] = useState(false);
  const [joining, setJoining] = useState(false);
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
    setSsid(network.ssid);
    setPassword("");
    setError("");
    setNotice("");
  };

  const beginJoin = (network) => {
    if (!network || network.active || joining || starting) return;
    const secret = ssid === network.ssid ? password : "";
    setSsid(network.ssid);
    if (ssid !== network.ssid) setPassword("");
    setError("");
    if (network.security && !secret) {
      setNotice(`Enter the password for ${network.ssid}, then press Join.`);
      return;
    }
    setNotice("");
    void connect(network.ssid, network.security ? secret : "");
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

  return (
    <InfoCard {...SECTIONS.wifi} gridSize={{ xs: 12 }}>
      <InfoRow label={mode === "ap" ? "Sharing:" : "Connected:"} value={connectedName} />
      {mode === "client" && current?.signal ? (
        <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.5 }}>
          Signal {current.signal}%
        </Typography>
      ) : null}
      {mode === "ap" ? (
        <Alert severity="info" sx={{ mt: 1.5 }}>
          This player is sharing {ap?.ssid || profile?.ssid || "its own network"}.
          {ap?.secured ? " The network asks for a password." : " The network is open."}
          {apAddress ? ` Open ${apAddress} on a device connected to that network to use the app.` : " Devices on that network can use the app."}
          {" "}Join a network below to leave the access point. Type the network name if search cannot run while the access point is on.
        </Alert>
      ) : null}
      <Box sx={{ display: "flex", justifyContent: "flex-end", mt: 1.5 }}>
        <Button size="small" variant="outlined" onClick={search} disabled={searching || joining || starting}>
          {searching ? "Searching" : "Search networks"}
        </Button>
      </Box>
      {error ? (
        <Typography variant="body2" color="error.main" sx={{ mt: 1 }}>
          {error}
        </Typography>
      ) : null}
      {notice ? (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
          {notice}
        </Typography>
      ) : null}
      {searching ? (
        <Box sx={{ display: "flex", justifyContent: "center", py: 2 }}>
          <CircularProgress size={22} />
        </Box>
      ) : null}
      {networks.length > 0 ? (
        <Box sx={{ mt: 1, maxHeight: 320, overflowY: "auto" }}>
          {networks.map((network) => (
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
                bgcolor: ssid === network.ssid ? "action.selected" : "transparent",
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
              {network.active ? null : (
                <Button
                  size="small"
                  variant="outlined"
                  onClick={(event) => {
                    event.stopPropagation();
                    beginJoin(network);
                  }}
                  disabled={joining || starting}
                >
                  {joining && ssid === network.ssid ? "Joining" : "Join"}
                </Button>
              )}
            </Box>
          ))}
        </Box>
      ) : null}
      <Box sx={{ display: "flex", gap: 1, mt: 1.5, alignItems: "flex-start", flexWrap: "wrap" }}>
        <TextField
          size="small"
          label="Network name"
          value={ssid}
          onChange={(event) => setSsid(event.target.value)}
          disabled={joining || starting}
          sx={{ flex: "1 1 160px" }}
        />
        <TextField
          size="small"
          type={showPassword ? "text" : "password"}
          label="Password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          disabled={joining || starting}
          sx={{ flex: "1 1 160px" }}
          InputProps={{
            endAdornment: (
              <InputAdornment position="end">
                <IconButton
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  onClick={() => setShowPassword((current) => !current)}
                  edge="end"
                  size="small"
                  disabled={joining || starting}
                >
                  {showPassword ? <VisibilityOffIcon /> : <VisibilityIcon />}
                </IconButton>
              </InputAdornment>
            ),
          }}
        />
        <Button
          variant="contained"
          size="small"
          onClick={join}
          disabled={joining || starting || !ssid.trim() || (needsPassword && !password)}
          sx={{ mt: 0.25 }}
        >
          {joining ? "Joining" : "Join"}
        </Button>
      </Box>
      <Box sx={{ mt: 2.5, pt: 2, borderTop: 1, borderColor: "divider" }}>
        <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 1, fontWeight: 600, letterSpacing: 0.5 }}>
          ACCESS POINT
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          Share {profile?.ssid || "Living Room Cloud"}
          {profile?.address ? ` at http://${profile.address}` : ""}. Leave the password empty for an open network.
          {profile?.secured ? " A password is already set. A new one replaces it, and a blank one removes it." : ""}
        </Typography>
        <Box sx={{ display: "flex", gap: 1, alignItems: "flex-start", flexWrap: "wrap" }}>
          <TextField
            size="small"
            type={showApPassword ? "text" : "password"}
            label="Access point password"
            value={apPassword}
            onChange={(event) => setApPassword(event.target.value)}
            disabled={starting || joining}
            helperText={apPassword.length > 0 && apPassword.length < 8 ? "Use 8 to 63 characters" : " "}
            sx={{ flex: "1 1 220px" }}
            InputProps={{
              endAdornment: (
                <InputAdornment position="end">
                  <IconButton
                    aria-label={showApPassword ? "Hide password" : "Show password"}
                    onClick={() => setShowApPassword((current) => !current)}
                    edge="end"
                    size="small"
                    disabled={starting || joining}
                  >
                    {showApPassword ? <VisibilityOffIcon /> : <VisibilityIcon />}
                  </IconButton>
                </InputAdornment>
              ),
            }}
          />
          <Button
            variant="outlined"
            size="small"
            onClick={share}
            disabled={starting || joining || (apPassword.length > 0 && (apPassword.length < 8 || apPassword.length > 63))}
            sx={{ mt: 0.25 }}
          >
            {starting ? "Starting" : mode === "ap" ? "Update access point" : "Start access point"}
          </Button>
        </Box>
      </Box>
    </InfoCard>
  );
}
