/**
 * USB drives: what is plugged in, and where downloads go.
 *
 * A drive is mounted by the device as soon as it is plugged in, and shows
 * up here and in Files. Picking one saves straight away. On a drive the
 * device keeps everything in one "Living Room Cloud" folder and leaves the
 * rest alone. With the chosen drive unplugged, new things land on the
 * device until it is back.
 */

import React, { useState } from "react";
import { MenuItem, Select } from "@mui/material";
import LibraryMusicRoundedIcon from "@mui/icons-material/LibraryMusicRounded";
import SdCardRoundedIcon from "@mui/icons-material/SdCardRounded";
import UsbRoundedIcon from "@mui/icons-material/UsbRounded";
import VideoLibraryRoundedIcon from "@mui/icons-material/VideoLibraryRounded";
import { SettingsNote, SettingsRow, SettingsSection } from "./settingsUi";
import YourFolders from "./YourFolders";
import { fetchDrives } from "../../utils/drives";
import { bytesToHumanReadable } from "../../utils/format";
import { usePoll } from "../../utils/live";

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

  const refresh = usePoll(fetchDrives, {
    every: REFRESH_MS,
    onData: (next) => {
      setState(next);
      setError("");
    },
    onError: (err) => setError(err.message),
  });

  const drives = state?.drives || [];
  const downloads = state?.downloads ?? config?.storage?.downloads ?? "";
  // Music goes where videos go until it is given a place of its own.
  const music = state?.music ?? config?.storage?.music ?? downloads;
  const plugged = (mount) => drives.some((drive) => drive.mount === mount);
  const power = powerNote(state?.power);

  const choose = async (key, mount) => {
    setSaving(true);
    try {
      // Only what was picked is sent. The device keeps the rest as it is.
      await onSave({ storage: { [key]: mount } });
      await refresh().catch(() => {});
    } finally {
      setSaving(false);
    }
  };

  const away = (mount, what) =>
    mount && state && !plugged(mount) ? ` ${driveName(mount)} isn't plugged in, so ${what} on this device for now.` : "";

  return (
    <>
      <SettingsSection title="Where things go" description="Pick a drive and new things go there. What's already saved stays put.">
        <PlaceRow
          icon={<VideoLibraryRoundedIcon />}
          label="Videos"
          detail={`Where new movies and shows land, and where they stay.${away(downloads, "they land")}`}
          value={downloads}
          drives={drives}
          disabled={saving || !state}
          onChange={(mount) => choose("downloads", mount)}
        />
        <PlaceRow
          icon={<LibraryMusicRoundedIcon />}
          label="Music"
          detail={`Where new songs and albums land, and where they stay.${away(music, "they land")}`}
          value={music}
          drives={drives}
          disabled={saving || !state}
          onChange={(mount) => choose("music", mount)}
        />
        <SettingsNote>
          Everything stays in the folder it was downloaded to, and shows up in your libraries from there. On a drive, it
          all lives in a “Living Room Cloud” folder, and the rest of the drive is left alone. What's on a drive joins
          your libraries whenever it's plugged in.
        </SettingsNote>
      </SettingsSection>

      <YourFolders folders={state?.folders} onSave={onSave} onChanged={refresh} />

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
    </>
  );
}
