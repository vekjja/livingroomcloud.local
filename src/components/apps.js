// The apps: everything the toolbar opens. Each one is a window on a computer
// and a page on a phone, and each is a module of one type on the dashboard.

import AutorenewIcon from "@mui/icons-material/Autorenew";
import DescriptionIcon from "@mui/icons-material/Description";
import DownloadingIcon from "@mui/icons-material/Downloading";
import FolderOpenIcon from "@mui/icons-material/FolderOpen";
import LibraryMusicIcon from "@mui/icons-material/LibraryMusic";
import MovieIcon from "@mui/icons-material/Movie";
import MusicNoteIcon from "@mui/icons-material/MusicNote";
import QueryStatsIcon from "@mui/icons-material/QueryStats";
import SearchIcon from "@mui/icons-material/Search";
import SettingsIcon from "@mui/icons-material/Settings";
import TerminalIcon from "@mui/icons-material/Terminal";
import VideoLibraryIcon from "@mui/icons-material/VideoLibrary";

// id is the toolbar button's name, which the saved button order uses.
// module is the dashboard module that is the app's window. admin marks what
// only an admin gets, and downloader what a downloader gets too. activity
// names whose state colors the button.
export const APPS = [
  {
    id: "player",
    title: "Video Player",
    short: "Player",
    icon: MovieIcon,
    activity: "video",
    module: { type: "moviePlayer", name: "Video Player" },
  },
  {
    id: "library",
    title: "Video Library",
    short: "Videos",
    icon: VideoLibraryIcon,
    module: { type: "videoLibrary", name: "Video Library" },
  },
  {
    id: "musicPlayer",
    title: "Music Player",
    short: "Music Player",
    icon: MusicNoteIcon,
    activity: "music",
    module: { type: "musicPlayer", name: "Music Player" },
  },
  {
    id: "music",
    title: "Music Library",
    short: "Music",
    icon: LibraryMusicIcon,
    module: { type: "musicLibrary", name: "Music Library" },
  },
  { id: "files", title: "Files", short: "Files", icon: FolderOpenIcon, module: { type: "files", name: "Files" } },
  {
    id: "search",
    title: "Torrent Search",
    short: "Search",
    icon: SearchIcon,
    downloader: true,
    module: { type: "torrents", name: "Torrents" },
  },
  {
    id: "downloads",
    title: "Downloads",
    short: "Downloads",
    icon: DownloadingIcon,
    downloader: true,
    activity: "downloads",
    module: { type: "torrentDownloads", name: "Downloads" },
  },
  {
    id: "conversions",
    title: "Conversions",
    short: "Conversions",
    icon: AutorenewIcon,
    admin: true,
    activity: "conversions",
    module: { type: "videoConversions", name: "Video Conversions" },
  },
  { id: "logs", title: "Logs", short: "Logs", icon: DescriptionIcon, admin: true, module: { type: "logs", name: "Logs" } },
  {
    id: "terminal",
    title: "Terminal",
    short: "Terminal",
    icon: TerminalIcon,
    admin: true,
    module: { type: "terminal", name: "Terminal" },
  },
  {
    id: "system",
    title: "System",
    short: "System",
    icon: QueryStatsIcon,
    module: { type: "systemInfo", info: "system", name: "System" },
  },
  {
    id: "deviceSettings",
    title: "Settings",
    short: "Settings",
    icon: SettingsIcon,
    module: { type: "settings", name: "Settings" },
  },
];

/** isApp says whether a dashboard module is this app's window. */
export function isApp(app, module) {
  return Boolean(module) && module.type === app.module.type && (app.module.info == null || module.info === app.module.info);
}

/** appFor finds the app a module type belongs to. */
export function appFor(type, info) {
  return APPS.find((app) => app.module.type === type && (app.module.info == null || info == null || app.module.info === info)) || null;
}

/**
 * The two players, and the library each plays from. One of them has something
 * on at a time. On a phone they are one tab, and lie over the app they were
 * opened from.
 */
export const PLAYERS = { moviePlayer: "videoLibrary", musicPlayer: "musicLibrary" };

// What a phone keeps while another app is in front. The film carries on, and a
// library is where it was left. The music is not in its player's hands.
export const KEPT_ON_PHONE = new Set(["moviePlayer", "videoLibrary", "musicLibrary"]);
