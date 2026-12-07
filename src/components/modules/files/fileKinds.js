import CodeRoundedIcon from "@mui/icons-material/CodeRounded";
import DescriptionOutlinedIcon from "@mui/icons-material/DescriptionOutlined";
import FolderZipOutlinedIcon from "@mui/icons-material/FolderZipOutlined";
import ImageOutlinedIcon from "@mui/icons-material/ImageOutlined";
import InsertDriveFileOutlinedIcon from "@mui/icons-material/InsertDriveFileOutlined";
import MovieOutlinedIcon from "@mui/icons-material/MovieOutlined";
import MusicNoteRoundedIcon from "@mui/icons-material/MusicNoteRounded";
import SubtitlesOutlinedIcon from "@mui/icons-material/SubtitlesOutlined";

// What a file is, from the end of its name.
const KINDS = [
  { kind: "video", Icon: MovieOutlinedIcon, color: "#b388ff", ends: "mp4 mkv mov avi webm m4v wmv ts mpg mpeg" },
  { kind: "audio", Icon: MusicNoteRoundedIcon, color: "#4dd0e1", ends: "mp3 flac wav ogg m4a aac opus" },
  { kind: "image", Icon: ImageOutlinedIcon, color: "#81c784", ends: "jpg jpeg png gif webp svg bmp heic" },
  { kind: "archive", Icon: FolderZipOutlinedIcon, color: "#ffb74d", ends: "zip tar gz tgz rar 7z bz2 xz" },
  { kind: "subtitle", Icon: SubtitlesOutlinedIcon, color: "#f48fb1", ends: "srt vtt ass sub idx" },
  { kind: "code", Icon: CodeRoundedIcon, color: "#64b5f6", ends: "json js py go sh yml yaml htm html css xml conf config ini" },
  { kind: "text", Icon: DescriptionOutlinedIcon, color: "#b0bec5", ends: "txt log md csv nfo pdf doc docx url" },
];
const OTHER = { kind: "other", Icon: InsertDriveFileOutlinedIcon, color: "#9e9e9e" };

const byEnd = new Map(KINDS.flatMap((kind) => kind.ends.split(" ").map((end) => [end, kind])));

/** fileKind is { kind, Icon, color } for a file's name. */
export function fileKind(name) {
  const text = String(name || "");
  return byEnd.get(text.slice(text.lastIndexOf(".") + 1).toLowerCase()) || OTHER;
}
