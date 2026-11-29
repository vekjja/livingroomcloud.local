import React from "react";
import {
  Button,
  TextField,
  FormControl,
  InputLabel,
  Divider,
  Box,
} from "@mui/material";
import SettingsModal from "../../common/SettingsModal";
import MovieIcon from "@mui/icons-material/Movie";
import DeleteButton from "../../common/DeleteButton";

export default function MoviePlayerSettingsModal({
  open,
  onClose,
  onSave,
  onDelete,
  movieData,
  onMovieDataChange,
  title = "Video Player",
  deleteTooltip = "Delete Video Player",
}) {
  const handleChange = (field, value) => {
    onMovieDataChange({
      ...movieData,
      [field]: value,
    });
  };

  const handleSave = () => {
    const raw = movieData.videoDir || movieData.movieDir || "";
    if (!raw.trim()) {
      alert("Please enter a video directory path");
      return;
    }
    let videoDir = raw.trim();
    if (!videoDir.startsWith("/")) videoDir = "/" + videoDir;
    onSave({ ...movieData, videoDir });
  };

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
        <>
          <Button onClick={onClose} color="inherit">
            Cancel
          </Button>
          <Button onClick={handleSave} color="primary" variant="contained">
            Save
          </Button>
        </>
      }
    >
      <Box sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
        <TextField
          label="Video directory"
          value={movieData.videoDir || movieData.movieDir || ""}
          onChange={(e) => handleChange("videoDir", e.target.value)}
          fullWidth
          placeholder="/Videos"
          helperText="Path to the video folder in the media library (for example, /Videos)"
        />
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
              MP4, MOV, WebM, and MKV. The browser decodes H.264, VP8, VP9, and
              AV1 video, with AAC, Opus, FLAC, AC-3, or E-AC-3 audio. Other
              audio, such as DTS, is skipped.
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
