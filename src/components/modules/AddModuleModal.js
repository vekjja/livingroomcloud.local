import React, { useState } from "react";
import {
  Button,
  Divider,
  List,
  ListItem,
  ListItemIcon,
  ListItemText,
  ListItemButton,
  Typography,
} from "@mui/material";
import SettingsModal from "../common/SettingsModal";
import LibraryMusicIcon from "@mui/icons-material/LibraryMusic";
import MovieIcon from "@mui/icons-material/Movie";
import VideoLibraryIcon from "@mui/icons-material/VideoLibrary";
import { SECTIONS } from "../common/SectionTitle";
import AddIcon from "@mui/icons-material/Add";
import SettingsIcon from "@mui/icons-material/Settings";
import MusicPlayerSettingsModal from "./music/MusicPlayerSettingsModal";
import MoviePlayerSettingsModal from "./movie/MoviePlayerSettingsModal";

export default function AddModuleModal({
  config,
  saveConfig,
  saveConfigToDevice,
  open = false,
  onClose,
  missingSettingsButtons = [],
  onAddSettingsButton,
}) {
  const [musicPlayerModalOpen, setMusicPlayerModalOpen] = useState(false);
  const [movieModalOpen, setMovieModalOpen] = useState(false);

  const [musicPlayerData, setMusicPlayerData] = useState({
    musicDir: "/music",
  });

  const [movieData, setMovieData] = useState({
    videoDir: "/Videos",
  });

  const handleOpenMusicPlayerModal = () => {
    setMusicPlayerData({
      name: "",
      musicDir: "/music",
    });
    setMusicPlayerModalOpen(true);
  };

  const handleCloseMusicPlayerModal = () => {
    setMusicPlayerModalOpen(false);
  };

  const handleOpenMovieModal = () => {
    setMovieData({
      name: "",
      videoDir: "/Videos",
    });
    setMovieModalOpen(true);
  };

  const handleCloseMovieModal = () => {
    setMovieModalOpen(false);
  };

  const handleMovieDataChange = (changes) => {
    setMovieData((prev) => ({ ...prev, ...changes }));
  };

  // Helper function to generate unique key
  const generateUniqueKey = (existingModules) => {
    if (!existingModules || existingModules.length === 0) {
      return 0;
    }
    const maxKey = Math.max(
      ...existingModules.map((m) => (typeof m.key === "number" ? m.key : -1))
    );
    return maxKey + 1;
  };

  const handleMusicPlayerDataChange = (changes) => {
    setMusicPlayerData((prev) => ({ ...prev, ...changes }));
  };

  const handleSaveMusicPlayer = () => {
    // Validate required fields
    if (!musicPlayerData.musicDir || musicPlayerData.musicDir.trim() === "") {
      alert("Please enter a music directory path");
      return;
    }

    const existingModules = config.modules || [];
    if (existingModules.some((mod) => mod.type === "musicPlayer")) return;
    const newMusicPlayer = {
      type: "musicPlayer",
      name: "Music",
      musicDir: musicPlayerData.musicDir.trim().startsWith("/")
        ? musicPlayerData.musicDir.trim()
        : "/" + musicPlayerData.musicDir.trim(),
      key: generateUniqueKey(existingModules),
    };

    const updatedModules = [...existingModules, newMusicPlayer];
    const configToSave = { modules: updatedModules };
    saveConfig(configToSave);
    saveConfigToDevice(configToSave);
    handleCloseMusicPlayerModal();
    onClose();
  };

  const handleSaveMovie = () => {
    const raw = movieData.videoDir || movieData.movieDir || "";
    if (!raw.trim()) {
      alert("Please enter a video directory path");
      return;
    }

    const existingModules = config.modules || [];
    if (existingModules.some((mod) => mod.type === "moviePlayer")) return;
    const videoDir = raw.trim().startsWith("/") ? raw.trim() : "/" + raw.trim();
    const newMovie = {
      type: "moviePlayer",
      name: "Video Player",
      videoDir,
      key: generateUniqueKey(existingModules),
    };

    const updatedModules = [...existingModules, newMovie];
    const configToSave = { modules: updatedModules };
    saveConfig(configToSave);
    saveConfigToDevice(configToSave);
    handleCloseMovieModal();
    onClose();
  };

  const handleAddCatalog = () => {
    const existingModules = config?.modules || [];
    if (existingModules.some((mod) => mod.type === "videoCatalog")) return;
    const player = existingModules.find((mod) => mod.type === "moviePlayer");
    const configToSave = {
      modules: [
        ...existingModules,
        {
          type: "videoCatalog",
          name: "Video Catalog",
          videoDir: player?.videoDir || "/Videos",
          key: generateUniqueKey(existingModules),
        },
      ],
    };
    saveConfig(configToSave);
    saveConfigToDevice(configToSave);
    onClose();
  };

  const handleAddTorrents = () => {
    const existingModules = config?.modules || [];
    if (existingModules.some((mod) => mod.type === "torrents")) return;
    const configToSave = {
      modules: [
        ...existingModules,
        {
          type: "torrents",
          name: SECTIONS.torrents.title,
          key: generateUniqueKey(existingModules),
        },
      ],
    };
    saveConfig(configToSave);
    saveConfigToDevice(configToSave);
    onClose();
  };

  const handleAddDownloads = () => {
    const existingModules = config?.modules || [];
    if (existingModules.some((mod) => mod.type === "torrentDownloads")) return;
    const configToSave = {
      modules: [
        ...existingModules,
        {
          type: "torrentDownloads",
          name: SECTIONS.downloads.title,
          key: generateUniqueKey(existingModules),
        },
      ],
    };
    saveConfig(configToSave);
    saveConfigToDevice(configToSave);
    onClose();
  };

  const handleAddConversions = () => {
    const existingModules = config?.modules || [];
    if (existingModules.some((mod) => mod.type === "videoConversions")) return;
    const configToSave = {
      modules: [
        ...existingModules,
        {
          type: "videoConversions",
          name: SECTIONS.conversions.title,
          key: generateUniqueKey(existingModules),
        },
      ],
    };
    saveConfig(configToSave);
    saveConfigToDevice(configToSave);
    onClose();
  };

  const handleAddSystemInfo = (info) => {
    const existingModules = config?.modules || [];
    if (
      existingModules.some(
        (mod) => mod.type === "systemInfo" && mod.info === info
      )
    ) {
      return;
    }
    const newModule = {
      type: "systemInfo",
      info,
      name: SECTIONS[info]?.title || "System Info",
      key: generateUniqueKey(existingModules),
    };
    const updatedModules = [...existingModules, newModule];
    const configToSave = { modules: updatedModules };
    saveConfig(configToSave);
    saveConfigToDevice(configToSave);
    onClose();
  };

  const hasSystemInfo = (info) =>
    (config?.modules || []).some(
      (mod) => mod.type === "systemInfo" && mod.info === info
    );

  const hasModule = (type) =>
    (config?.modules || []).some((mod) => mod.type === type);

  const CpuIcon = SECTIONS.cpu.icon;
  const MemoryIcon = SECTIONS.memory.icon;
  const NetworkIcon = SECTIONS.network.icon;
  const StorageIcon = SECTIONS.storage.icon;
  const ConversionsIcon = SECTIONS.conversions.icon;
  const TorrentsIcon = SECTIONS.torrents.icon;
  const DownloadsIcon = SECTIONS.downloads.icon;

  return (
    <>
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
            <AddIcon color="primary" />
            Add Module
          </span>
        }
        actions={
          <Button onClick={onClose} color="inherit">
            Cancel
          </Button>
        }
      >
        <List>
          <ListItem disablePadding>
            <ListItemButton
              onClick={handleOpenMusicPlayerModal}
              disabled={hasModule("musicPlayer")}
            >
              <ListItemIcon>
                <LibraryMusicIcon />
              </ListItemIcon>
              <ListItemText
                primary="Music"
                secondary="Play music from the media library"
              />
            </ListItemButton>
          </ListItem>

          <ListItem disablePadding>
            <ListItemButton
              onClick={handleOpenMovieModal}
              disabled={hasModule("moviePlayer")}
            >
              <ListItemIcon>
                <MovieIcon />
              </ListItemIcon>
              <ListItemText
                primary="Video Player"
                secondary="Play a video chosen from the catalog"
              />
            </ListItemButton>
          </ListItem>

          <ListItem disablePadding>
            <ListItemButton
              onClick={handleAddCatalog}
              disabled={hasModule("videoCatalog")}
            >
              <ListItemIcon>
                <VideoLibraryIcon />
              </ListItemIcon>
              <ListItemText
                primary="Video Catalog"
                secondary="Browse videos and open them in the player"
              />
            </ListItemButton>
          </ListItem>

          <ListItem disablePadding>
            <ListItemButton
              onClick={handleAddTorrents}
              disabled={hasModule("torrents")}
            >
              <ListItemIcon>
                <TorrentsIcon />
              </ListItemIcon>
              <ListItemText
                primary={SECTIONS.torrents.title}
                secondary="Search the web for new torrents"
              />
            </ListItemButton>
          </ListItem>

          <ListItem disablePadding>
            <ListItemButton
              onClick={handleAddDownloads}
              disabled={hasModule("torrentDownloads")}
            >
              <ListItemIcon>
                <DownloadsIcon />
              </ListItemIcon>
              <ListItemText
                primary={SECTIONS.downloads.title}
                secondary="Queued and active torrents, in download order"
              />
            </ListItemButton>
          </ListItem>

          <ListItem disablePadding>
            <ListItemButton
              onClick={handleAddConversions}
              disabled={hasModule("videoConversions")}
            >
              <ListItemIcon>
                <ConversionsIcon />
              </ListItemIcon>
              <ListItemText
                primary={SECTIONS.conversions.title}
                secondary="Videos the server is converting for streaming"
              />
            </ListItemButton>
          </ListItem>

        <Divider sx={{ my: 1 }} />
          <ListItem>
            <ListItemText
              primary="System Info"
              secondary="Live CPU, memory, network, and storage"
            />
          </ListItem>
          <ListItem disablePadding>
            <ListItemButton
              onClick={() => handleAddSystemInfo("cpu")}
              disabled={hasSystemInfo("cpu")}
            >
              <ListItemIcon>
                <CpuIcon />
              </ListItemIcon>
              <ListItemText
                primary={SECTIONS.cpu.title}
                secondary="Usage, cores, and load"
              />
            </ListItemButton>
          </ListItem>
          <ListItem disablePadding>
            <ListItemButton
              onClick={() => handleAddSystemInfo("memory")}
              disabled={hasSystemInfo("memory")}
            >
              <ListItemIcon>
                <MemoryIcon />
              </ListItemIcon>
              <ListItemText
                primary={SECTIONS.memory.title}
                secondary="Free, used, and total memory"
              />
            </ListItemButton>
          </ListItem>
          <ListItem disablePadding>
            <ListItemButton
              onClick={() => handleAddSystemInfo("network")}
              disabled={hasSystemInfo("network")}
            >
              <ListItemIcon>
                <NetworkIcon />
              </ListItemIcon>
              <ListItemText
                primary={SECTIONS.network.title}
                secondary="Name, hostname, IP, and MAC"
              />
            </ListItemButton>
          </ListItem>
          <ListItem disablePadding>
            <ListItemButton
              onClick={() => handleAddSystemInfo("storage")}
              disabled={hasSystemInfo("storage")}
            >
              <ListItemIcon>
                <StorageIcon />
              </ListItemIcon>
              <ListItemText
                primary={SECTIONS.storage.title}
                secondary="Disks on this computer"
              />
            </ListItemButton>
          </ListItem>

          {Array.isArray(missingSettingsButtons) &&
            missingSettingsButtons.length > 0 && (
              <>
                <Divider sx={{ my: 1 }} />
                <ListItem disablePadding>
                  <ListItemButton disabled>
                    <ListItemIcon>
                      <SettingsIcon />
                    </ListItemIcon>
                    <ListItemText
                      primary="Add Settings Button"
                      secondary="Add a button back to the top bar"
                    />
                  </ListItemButton>
                </ListItem>

                {missingSettingsButtons.map((b) => (
                  <ListItem key={b.id} disablePadding>
                    <ListItemButton
                      onClick={() => {
                        if (onAddSettingsButton) onAddSettingsButton(b.id);
                      }}
                    >
                      <ListItemIcon>
                        <AddIcon />
                      </ListItemIcon>
                      <ListItemText primary={b.label || b.id} />
                    </ListItemButton>
                  </ListItem>
                ))}
              </>
            )}
        </List>
        <Typography variant="body2" color="text.secondary" sx={{ px: 2, pt: 1 }}>
          Modules are saved in this browser for the current device. Clearing
          the browser cache resets that layout.
        </Typography>
      </SettingsModal>

      <MusicPlayerSettingsModal
        open={musicPlayerModalOpen}
        onClose={handleCloseMusicPlayerModal}
        onSave={handleSaveMusicPlayer}
        musicPlayerData={musicPlayerData}
        onMusicPlayerDataChange={handleMusicPlayerDataChange}
      />

      <MoviePlayerSettingsModal
        open={movieModalOpen}
        onClose={handleCloseMovieModal}
        onSave={handleSaveMovie}
        movieData={movieData}
        onMovieDataChange={handleMovieDataChange}
      />
    </>
  );
}
