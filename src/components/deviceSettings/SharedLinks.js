import React, { useState } from "react";
import { Button, IconButton, Tooltip } from "@mui/material";
import IosShareRoundedIcon from "@mui/icons-material/IosShareRounded";
import MovieRoundedIcon from "@mui/icons-material/MovieRounded";
import MusicNoteRoundedIcon from "@mui/icons-material/MusicNoteRounded";
import { plural } from "../../utils/format";
import { useLive } from "../../utils/live";
import { liveShares, openSheet, removeShare, sheetFor, untilWords } from "../../utils/shares";
import { CopyButton, pillSx } from "../common/controls";
import { SettingsNote, SettingsRow, SettingsSection } from "./settingsUi";

const removeSx = { ...pillSx, color: "error.main", minWidth: 0 };

const ASLEEP = {
  off: "Remote access is off, so these are asleep. They wake up when you turn it back on.",
  unlinked: "This device isn't linked to an account, so these are asleep.",
  offline: "livingroom.cloud can't be reached right now, so these can't be opened.",
};

function about(link) {
  const started = link.kind === "song" ? "Played" : "Watched";
  return [
    link.subtitle,
    link.missing ? "Not in the library any more" : link.watching ? "Being watched now" : untilWords(link.ends),
    link.password ? "Password" : "",
    link.once ? "Plays once" : "",
    link.started && !link.once ? `${started} ${link.started === 1 ? "once" : plural(link.started, "time")}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

function ShareAgain({ link }) {
  const sheet = sheetFor(link);
  if (!sheet) return <CopyButton text={link.url} label="Copy the link" />;
  const press = sheet === "here" ? { onClick: () => openSheet(link) } : { component: "a", href: sheet, target: "_blank", rel: "noopener" };
  return (
    <Tooltip title="Share it again">
      <IconButton size="small" aria-label="Share it again" {...press}>
        <IosShareRoundedIcon fontSize="small" />
      </IconButton>
    </Tooltip>
  );
}

/** The links that are out, under Remote access. Nothing shows until there is one. */
export default function SharedLinks() {
  const [{ links, reason }, setAnswer] = useState({ links: [], reason: "" });
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  useLive(liveShares, { every: 10000, enabled: true, onData: setAnswer, onError: () => {} });

  const remove = async (id) => {
    setBusy(id);
    setError("");
    try {
      await removeShare(id);
    } catch (err) {
      setError(err.message);
    }
    setBusy("");
  };

  if (!links.length) return null;
  return (
    <SettingsSection title="Shared links" description="Each one opens a single video or song, for anyone who has it.">
      {ASLEEP[reason] ? <SettingsNote tone="warning">{ASLEEP[reason]}</SettingsNote> : null}
      {links.map((link) => (
        <SettingsRow key={link.id} icon={link.kind === "song" ? <MusicNoteRoundedIcon /> : <MovieRoundedIcon />} label={link.title} detail={about(link)}>
          {link.url ? <ShareAgain link={link} /> : null}
          <Button size="small" onClick={() => remove(link.id)} disabled={busy === link.id} aria-label={`Remove the link to ${link.title}`} sx={removeSx}>
            Remove
          </Button>
        </SettingsRow>
      ))}
      {error ? <SettingsNote tone="error">{error}</SettingsNote> : null}
    </SettingsSection>
  );
}
