/**
 * USB drives: what is plugged in, and where downloads and new videos go.
 *
 * A drive is mounted by the device as soon as it is plugged in, and shows
 * up here and in Files. Picking one saves straight away. On a drive the
 * device keeps everything in one "Living Room Cloud" folder and leaves the
 * rest alone. With the chosen drive unplugged, new things land on the
 * device until it is back.
 */

import React, { useCallback, useEffect, useState } from "react";
import { MenuItem, Select } from "@mui/material";
import DownloadRoundedIcon from "@mui/icons-material/DownloadRounded";
import SdCardRoundedIcon from "@mui/icons-material/SdCardRounded";
import UsbRoundedIcon from "@mui/icons-material/UsbRounded";
import VideoLibraryRoundedIcon from "@mui/icons-material/VideoLibraryRounded";
import { SettingsNote, SettingsRow, SettingsSection } from "./settingsUi";
import { fetchDrives } from "../../utils/drives";
import { bytesToHumanReadable } from "../../utils/format";

// How often to look again while the card is open, so a drive that is
// plugged in shows up without a reload.
const REFRESH_MS = 5000;

function space(disk) {
  if (!disk || !disk.total) return "";
  return `${bytesToHumanReadable(disk.free)} free of ${bytesToHumanReadable(disk.total)}`;
}

function driveName(mount) {
  return String(mount || "").split("/").filter(Boolean).pop() || "USB drive";
}

function powerNote(power) {
  if (!power) return null;
  if (power.overCurrent > 0 && power.limited) {
    return {
      tone: "warning",
      text:
        "⚡ A USB drive asked for more power than the ports can give, so the Pi switched them off. With this power " +
        "supply the USB ports share 600 mA: plenty for a flash drive, not enough for most hard drives. Try the " +
        "official 27 W power supply, a powered USB hub, or a drive with its own power adapter, then plug it in again.",
    };
  }
  if (power.overCurrent > 0) {
    return {
      tone: "warning",
      text:
        "⚡ A USB port asked for more power than it can give and was switched off. A powered USB hub or a drive " +
        "with its own power adapter will sort it out. Then plug the drive in again.",
    };
  }
  if (power.limited) {
    return {
      tone: "muted",
      text:
        "Heads up: with this power supply the USB ports share 600 mA. Flash drives and most SSDs are fine; a " +
        "spinning hard drive may need its own power or the official 27 W supply.",
    };
  }
  return null;
}

function PlaceRow({ icon, label, detail, value, drives, disabled, onChange }) {
  const known = value === "" || drives.some((drive) => drive.mount === value);
  return (
    <SettingsRow icon={icon} label={label} detail={detail}>
      <Select
        size="small"
        value={value}
        // "" is this device. Without this the picker would show it as blank.
        displayEmpty
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        inputProps={{ "aria-label": label }}
        sx={{ minWidth: 150, maxWidth: 220, fontSize: "0.875rem" }}
      >
        <MenuItem value="">This device</MenuItem>
        {drives.map((drive) => (
          <MenuItem key={drive.mount} value={drive.mount} disabled={!drive.writable}>
            {drive.writable ? drive.name : `${drive.name} (read-only)`}
          </MenuItem>
        ))}
        {known ? null : <MenuItem value={value}>{`${driveName(value)} (unplugged)`}</MenuItem>}
      </Select>
    </SettingsRow>
  );
}

export default function StorageCard({ config, onSave }) {
  const [state, setState] = useState(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      setState(await fetchDrives());
      setError("");
    } catch (err) {
      setError(err.message || "Couldn't check the drives");
    }
  }, []);

  useEffect(() => {
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);

  const drives = state?.drives || [];
  const downloads = state?.downloads ?? config?.storage?.downloads ?? "";
  const videos = state?.videos ?? config?.storage?.videos ?? "";
  const plugged = (mount) => drives.some((drive) => drive.mount === mount);
  const power = powerNote(state?.power);

  const choose = async (key, mount) => {
    setSaving(true);
    try {
      await onSave({ storage: { downloads, videos, [key]: mount } });
      await load();
    } finally {
      setSaving(false);
    }
  };

  const away = (mount, what) =>
    mount && state && !plugged(mount) ? ` ${driveName(mount)} isn't plugged in, so ${what} on this device for now.` : "";

  return (
    <>
      <SettingsSection title="Drives" description="Plug in a USB drive and it shows up here and in Files, ready to go.">
        <SettingsRow icon={<SdCardRoundedIcon />} label="This device" detail={space(state?.device) || "Checking…"} />
        {drives.map((drive) => (
          <SettingsRow
            key={drive.mount}
            icon={<UsbRoundedIcon />}
            label={drive.name}
            detail={[space(drive), drive.writable ? "" : "read-only"].filter(Boolean).join(" · ")}
          />
        ))}
        {state && drives.length === 0 ? (
          <SettingsNote>No USB drives plugged in yet. Plug one in and it'll pop up here in a few seconds.</SettingsNote>
        ) : null}
        {power ? <SettingsNote tone={power.tone}>{power.text}</SettingsNote> : null}
        {error ? <SettingsNote tone="error">{error}</SettingsNote> : null}
      </SettingsSection>

      <SettingsSection title="Where things go" description="Pick a drive and new things go there. What's already saved stays put.">
        <PlaceRow
          icon={<DownloadRoundedIcon />}
          label="Downloads"
          detail={`Where new video downloads land.${away(downloads, "they land")}`}
          value={downloads}
          drives={drives}
          disabled={saving || !state}
          onChange={(mount) => choose("downloads", mount)}
        />
        <PlaceRow
          icon={<VideoLibraryRoundedIcon />}
          label="Saved videos"
          detail={`Where finished downloads and conversions are kept.${away(videos, "they're kept")}`}
          value={videos}
          drives={drives}
          disabled={saving || !state}
          onChange={(mount) => choose("videos", mount)}
        />
        <SettingsNote>
          On a drive, everything lives in a “Living Room Cloud” folder, and the rest of the drive is left alone. Its
          videos join the library whenever it's plugged in.
        </SettingsNote>
      </SettingsSection>
    </>
  );
}
