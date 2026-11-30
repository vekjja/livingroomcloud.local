import React from "react";
import {
  Button,
  InputLabel,
  Divider,
  Box,
  FormControl,
} from "@mui/material";
import SettingsModal from "../../common/SettingsModal";
import MovieIcon from "@mui/icons-material/Movie";
import DeleteButton from "../../common/DeleteButton";

export default function MoviePlayerSettingsModal({
  open,
  onClose,
  onDelete,
  title = "Video Player",
  deleteTooltip = "Delete Video Player",
}) {
  return (
    <SettingsModal
      open={open}
      onClose={onClose}
      title={
        <span
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: "8px",
            width: "100%",
          }}
        >
          <MovieIcon color="primary" />
          {title}
        </span>
      }
      actions={
        <Button onClick={onClose} color="inherit">
          Close
        </Button>
      }
    >
      <Box sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
        <Box
          sx={{
            padding: 2,
            backgroundColor: "rgba(0, 0, 0, 0.1)",
            borderRadius: 1,
          }}
        >
          <InputLabel sx={{ fontSize: "0.875rem", color: "text.secondary" }}>
            Supported video formats
          </InputLabel>
          <Box sx={{ marginTop: 1 }}>
            <span style={{ fontSize: "0.875rem", color: "text.secondary" }}>
              MP4 with H.264 video. Every audio language is kept and played as
              AAC, and text subtitles can be turned on. Picture subtitles, such
              as Blu-ray PGS, cannot be shown.
            </span>
          </Box>
        </Box>
        {onDelete && (
          <>
            <Divider sx={{ marginTop: 2, marginBottom: 1 }} />
            <FormControl fullWidth>
              <Box sx={{ display: "flex", justifyContent: "center" }}>
                <DeleteButton onClick={onDelete} tooltip={deleteTooltip} />
              </Box>
            </FormControl>
          </>
        )}
      </Box>
    </SettingsModal>
  );
}
