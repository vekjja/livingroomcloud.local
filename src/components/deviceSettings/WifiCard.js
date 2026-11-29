import React, { useEffect, useRef, useState } from "react";
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  List,
  ListItemButton,
  ListItemText,
  TextField,
  Typography,
} from "@mui/material";
import LockIcon from "@mui/icons-material/Lock";
import InfoCard from "../common/InfoCard";
import InfoRow from "../common/InfoRow";
import { SECTIONS } from "../common/SectionTitle";
import { fetchWifi, joinWifi, scanWifi } from "../../utils/wifi";

export default function WifiCard() {
  const [current, setCurrent] = useState(null);
  const [mode, setMode] = useState("down");
  const [ap, setAp] = useState(null);
  const [networks, setNetworks] = useState([]);
  const [searching, setSearching] = useState(false);
  const [joining, setJoining] = useState(false);
  const [ssid, setSsid] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const pollRef = useRef(null);

  const applyStatus = (body) => {
    setMode(body?.mode || (body?.connected ? "client" : "down"));
    setAp(body?.ap || null);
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
    const known = networks.find((network) => network.ssid === name);
    setJoining(true);
    setError("");
    setNotice("");
    const wasAp = mode === "ap";
    try {
      const body = await joinWifi(name, password);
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
          This player is sharing {ap?.ssid || "its own network"} because it could not join Wi-Fi.
          {apAddress ? ` Open ${apAddress} on a device connected to that network to use the app.` : " Devices on that network can use the app."}
          {" "}Join a network below to leave the access point. Type the network name if search cannot run while the access point is on.
        </Alert>
      ) : null}
      <Box sx={{ display: "flex", justifyContent: "flex-end", mt: 1.5 }}>
        <Button size="small" variant="outlined" onClick={search} disabled={searching || joining}>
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
        <List dense sx={{ mt: 1 }}>
          {networks.map((network) => (
            <ListItemButton
              key={network.ssid}
              selected={ssid === network.ssid}
              onClick={() => choose(network)}
              disabled={joining}
            >
              <ListItemText
                primary={network.ssid}
                secondary={network.active ? "Connected" : network.security || "Open"}
              />
              {network.security ? <LockIcon fontSize="small" color="action" /> : null}
              <Typography variant="caption" color="text.secondary" sx={{ ml: 1, minWidth: 36, textAlign: "right" }}>
                {network.signal}%
              </Typography>
            </ListItemButton>
          ))}
        </List>
      ) : null}
      <Box sx={{ display: "flex", gap: 1, mt: 1.5, alignItems: "flex-start", flexWrap: "wrap" }}>
        <TextField
          size="small"
          label="Network name"
          value={ssid}
          onChange={(event) => setSsid(event.target.value)}
          disabled={joining}
          sx={{ flex: "1 1 160px" }}
        />
        <TextField
          size="small"
          type="password"
          label="Password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          disabled={joining}
          sx={{ flex: "1 1 160px" }}
        />
        <Button
          variant="contained"
          size="small"
          onClick={join}
          disabled={joining || !ssid.trim() || (needsPassword && !password)}
          sx={{ mt: 0.25 }}
        >
          {joining ? "Joining" : "Join"}
        </Button>
      </Box>
    </InfoCard>
  );
}
