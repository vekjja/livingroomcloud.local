import React, { useId, useRef, useState } from "react";
import { Box, Button, Dialog, Typography } from "@mui/material";
import { alpha } from "@mui/material/styles";
import { pillSx, scrollbarSx } from "./controls";

// On a phone the buttons share the width, and are tall enough for a thumb.
const buttonSx = { ...pillSx, minHeight: 36, flex: { xs: "1 1 0", sm: "0 0 auto" }, height: { xs: 44, sm: 36 }, borderRadius: "22px" };

// The picture of what it is about, or else an icon for what it does.
function Badge({ icon: Icon, picture, danger }) {
  const [failed, setFailed] = useState("");
  if (picture && picture !== failed) {
    return (
      <Box
        component="img"
        src={picture}
        alt=""
        onError={() => setFailed(picture)}
        sx={{ flex: "0 0 auto", width: 48, height: 72, objectFit: "cover", borderRadius: "8px", boxShadow: "0 4px 14px rgba(0, 0, 0, 0.5)" }}
      />
    );
  }
  if (!Icon) return null;
  return (
    <Box
      sx={(theme) => {
        const color = danger ? theme.palette.error.main : theme.palette.primary.main;
        return {
          flex: "0 0 auto",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          width: 40,
          height: 40,
          borderRadius: "12px",
          color,
          bgcolor: alpha(color, 0.14),
        };
      }}
    >
      <Icon sx={{ fontSize: 22 }} />
    </Box>
  );
}

/**
 * Prompt is the small window every question and little form in the app uses:
 * what it is about on top, what there is to fill in below that, and the
 * buttons. Enter in a field is the same as pressing the main button.
 * @param {Object} props
 * @param {boolean} [props.open] - For one that stays mounted. Its words stay while it fades out.
 * @param {React.ElementType} [props.icon]
 * @param {string} [props.picture] - The address of a poster, in place of the icon.
 * @param {string} props.title
 * @param {React.ReactNode} [props.detail]
 * @param {() => void} props.onClose
 * @param {string} [props.cancel] - What the button that only closes it says.
 * @param {string} [props.go] - What the main button says. Without it there is none.
 * @param {() => void} [props.onGo]
 * @param {string} [props.going] - What the main button says while it is busy.
 * @param {boolean} [props.busy] - Work is under way. It cannot be closed until that ends.
 * @param {boolean} [props.working] - The work is the main button's. The same as busy unless it is given.
 * @param {boolean} [props.ready] - False while the main button cannot be pressed yet.
 * @param {boolean} [props.danger] - The main button takes something away.
 * @param {string} [props.error] - What went wrong.
 * @param {React.ReactNode} [props.aside] - A button on the other side of the row.
 * @param {number} [props.width]
 * @param {React.ReactNode} [props.children]
 */
export default function Prompt(props) {
  const { open = true, onClose } = props;
  const shown = useRef(props);
  if (open) shown.current = props;
  const { icon, picture, title, detail, cancel = "Cancel", go, going, onGo, ready = true, danger, error, aside, width = 420, children } = shown.current;
  const { busy = false, working = busy } = shown.current;
  const id = useId();

  const submit = (event) => {
    event.preventDefault();
    if (!go) onClose();
    else if (ready && !busy) onGo();
  };

  return (
    <Dialog
      open={open}
      onClose={busy ? undefined : onClose}
      maxWidth={false}
      aria-labelledby={`${id}-title`}
      aria-describedby={detail ? `${id}-detail` : undefined}
      PaperProps={{
        component: "form",
        noValidate: true,
        onSubmit: submit,
        sx: {
          width,
          maxWidth: "calc(100% - 32px)",
          m: 2,
          // The TV's remote floats above a dialog, so it stays clear of that.
          maxHeight: "calc(100% - 32px - var(--tv-remote-height, 0px))",
          mb: "calc(16px + var(--tv-remote-height, 0px))",
        },
      }}
    >
      <Box sx={{ display: "flex", alignItems: detail ? "flex-start" : "center", gap: 1.75, p: 2.5, pb: children ? 2 : 1 }}>
        <Badge icon={icon} picture={picture} danger={danger} />
        <Box sx={{ minWidth: 0, flex: "1 1 auto", pt: detail ? 0.25 : 0 }}>
          <Typography id={`${id}-title`} component="h2" sx={{ fontSize: "1.0625rem", fontWeight: 700, lineHeight: 1.35, overflowWrap: "anywhere" }}>
            {title}
          </Typography>
          {detail ? (
            <Typography
              id={`${id}-detail`}
              component="div"
              sx={{ mt: 0.5, fontSize: "0.875rem", lineHeight: 1.5, color: "rgba(255, 255, 255, 0.72)", overflowWrap: "anywhere" }}
            >
              {detail}
            </Typography>
          ) : null}
        </Box>
      </Box>
      {children ? (
        // The room on top is for the label of a field that comes first.
        <Box sx={{ minHeight: 0, overflowY: "auto", px: 2.5, pt: 0.75, ...scrollbarSx }}>{children}</Box>
      ) : null}
      {error ? (
        <Typography role="alert" sx={{ px: 2.5, pt: 1.5, fontSize: "0.875rem", lineHeight: 1.45, color: "error.light", overflowWrap: "anywhere" }}>
          {error}
        </Typography>
      ) : null}
      <Box sx={{ flex: "0 0 auto", display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 1, p: 2.5, pt: 2.25 }}>
        {aside ? <Box sx={{ mr: "auto" }}>{aside}</Box> : null}
        <Button
          onClick={onClose}
          disabled={busy}
          sx={{ ...buttonSx, color: "text.primary", bgcolor: "rgba(255, 255, 255, 0.08)", "&:hover": { bgcolor: "rgba(255, 255, 255, 0.14)" } }}
        >
          {cancel}
        </Button>
        {go ? (
          <Button
            type="submit"
            variant="contained"
            color={danger ? "error" : "primary"}
            disabled={busy || !ready}
            sx={{ ...buttonSx, fontWeight: 700, color: danger ? "#fff" : "#000" }}
          >
            {working && going ? going : go}
          </Button>
        ) : null}
      </Box>
    </Dialog>
  );
}
