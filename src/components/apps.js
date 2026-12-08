// The apps: everything the toolbar opens. Each one is a window on a computer
// and a page on a phone, and each is a module of one type on the dashboard.

import AutorenewIcon from "@mui/icons-material/Autorenew";
import DescriptionIcon from "@mui/icons-material/Description";
import DownloadingIcon from "@mui/icons-material/Downloading";
import FolderOpenIcon from "@mui/icons-material/FolderOpen";
import LibraryMusicIcon from "@mui/icons-material/LibraryMusic";
import PlayCircleIcon from "@mui/icons-material/PlayCircle";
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
    title: "Player",
    short: "Player",
    icon: PlayCircleIcon,
    activity: "player",
    // Its window is one of PLAYERS, whichever has something on.
    players: true,
    module: { type: "moviePlayer", name: "Player" },
  },
  {
    id: "library",
    title: "Video Library",
    short: "Videos",
    icon: VideoLibraryIcon,
    module: { type: "videoLibrary", name: "Video Library" },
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

/**
 * The player of videos and the player of music, and the library each plays
 * from. One has something on at a time, so they are one app with one window,
 * which holds the one that is needed. On a phone it lies over the app it was
 * opened from.
 */
export const PLAYERS = { moviePlayer: "videoLibrary", musicPlayer: "musicLibrary" };

const ofType = (app, type) => app.module.type === type || Boolean(app.players && PLAYERS[type]);

/** isApp says whether a dashboard module is this app's window. */
export function isApp(app, module) {
  return Boolean(module) && ofType(app, module.type) && (app.module.info == null || module.info === app.module.info);
}

/** appFor finds the app a module type belongs to. */
export function appFor(type, info) {
  return APPS.find((app) => ofType(app, type) && (app.module.info == null || info == null || app.module.info === info)) || null;
}

// What a phone keeps while another app is in front. The film carries on, and a
// library is where it was left. The music is not in its player's hands.
export const KEPT_ON_PHONE = new Set(["moviePlayer", "videoLibrary", "musicLibrary"]);
