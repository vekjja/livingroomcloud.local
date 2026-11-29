import React, { useEffect, useState } from "react";
import {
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
  const [networks, setNetworks] = useState([]);
  const [searching, setSearching] = useState(false);
  const [joining, setJoining] = useState("");
  const [picked, setPicked] = useState(null);
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");

  const refresh = async () => {
    try {
      const body = await fetchWifi();
      setCurrent(body.connected ? body.network : null);
    } catch (err) {
      setError(err?.message || "Could not read the Wi-Fi connection");
    }
  };

  useEffect(() => {
    refresh();
  }, []);

  const search = async () => {
    setSearching(true);
    setError("");
    setPicked(null);
    setPassword("");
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
    setPicked(network);
    setPassword("");
    setError("");
  };

  const join = async () => {
    if (!picked?.ssid) return;
    setJoining(picked.ssid);
    setError("");
    try {
      const body = await joinWifi(picked.ssid, picked.security ? password : "");
      setCurrent(body.connected ? body.network : { ssid: picked.ssid, signal: picked.signal, security: picked.security, active: true });
      setPicked(null);
      setPassword("");
      setNetworks([]);
    } catch (err) {
      setError(err?.message || "Could not join that network");
    } finally {
      setJoining("");
    }
  };

  const connectedName = current?.ssid || "Not connected";

  return (
    <InfoCard {...SECTIONS.wifi} gridSize={{ xs: 12 }}>
      <InfoRow label="Connected:" value={connectedName} />
      {current?.signal ? (
        <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.5 }}>
          Signal {current.signal}%
        </Typography>
      ) : null}
      <Box sx={{ display: "flex", justifyContent: "flex-end", mt: 1.5 }}>
        <Button size="small" variant="outlined" onClick={search} disabled={searching || Boolean(joining)}>
          {searching ? "Searching" : "Search networks"}
        </Button>
      </Box>
      {error ? (
        <Typography variant="body2" color="error.main" sx={{ mt: 1 }}>
          {error}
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
              selected={picked?.ssid === network.ssid}
              onClick={() => choose(network)}
              disabled={Boolean(joining)}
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
      {picked && !picked.active ? (
        <Box sx={{ display: "flex", gap: 1, mt: 1, alignItems: "flex-start" }}>
          {picked.security ? (
            <TextField
              size="small"
              type="password"
              label="Password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              fullWidth
            />
          ) : null}
          <Button variant="contained" size="small" onClick={join} disabled={Boolean(joining) || (picked.security && !password)}>
            {joining === picked.ssid ? "Joining" : "Join"}
          </Button>
        </Box>
      ) : null}
    </InfoCard>
  );
}
