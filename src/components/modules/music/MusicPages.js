// The pages of the music window: the shelves it opens with, and the page of
// an album, an artist, a playlist or the liked songs.

import React, { memo, useEffect, useMemo, useState } from "react";
import { Box, Button, IconButton, Tooltip, Typography } from "@mui/material";
import AddRoundedIcon from "@mui/icons-material/AddRounded";
import LibraryMusicOutlinedIcon from "@mui/icons-material/LibraryMusicOutlined";
import MoreHorizRoundedIcon from "@mui/icons-material/MoreHorizRounded";
import OpenInNewRoundedIcon from "@mui/icons-material/OpenInNewRounded";
import PauseRoundedIcon from "@mui/icons-material/PauseRounded";
import PlayArrowRoundedIcon from "@mui/icons-material/PlayArrowRounded";
import ShuffleRoundedIcon from "@mui/icons-material/ShuffleRounded";
import { plural } from "../../../utils/format";
import { coverUrl } from "../../../utils/musicLibrary";
import { fetchSimilar, findToDownload, useCanFetch } from "../../../utils/suggestions";
import { EmptyState, labelSx, pillSx, primaryPillSx, scrollbarSx } from "../../common/controls";
import Shelf, { shelfTitleSx } from "../library/Shelf";
import SortButton, { useOrder } from "../library/SortButton";
import { useGrowingList } from "../library/useGrowingList";
import { dotted } from "../movie/libraryModel";
import { BackButton } from "../movie/TitlePage";
import { FoundCard, ItemArt, ItemCard, NewPlaylistCard, SongList, nameOf } from "./MusicCards";
import { UNKNOWN, lastAdded, playTime } from "./musicModel";
import { placeLike } from "./suggested";

const NARROW = "@container (max-width: 459.95px)";

// A playlist longer than this is not dragged into order song by song.
const MOST_ARRANGED = 400;

const MOST_SIMILAR = 12;

// A search shows this many songs. More than that is a reason to type more.
const MOST_FOUND = 200;

const ALL_SONGS = { kind: "songs", key: "all", label: "All songs" };

// A row that scrolls sideways draws this many at most. More than that is a
// reason to open the kind it is of, or to type more.
const MOST_DRAWN_IN_ROW = 60;

/**
 * Cards is a row or a grid of albums, artists or playlists. A grid of a whole
 * library is drawn a part at a time, as nobody sees a thousand covers at once
 * and a phone cannot hold them.
 */
function Cards({ items, row, loose, first, children, ...card }) {
  const drawn = useGrowingList(`music cards ${items[0]?.kind || ""} ${items.length}`, row ? 0 : items.length);
  const shown = row ? items.slice(0, MOST_DRAWN_IN_ROW) : items.slice(0, drawn.count);
  return (
    <>
      <Box className={row ? (loose ? "mu-row loose" : "mu-row") : "mu-grid"} sx={row ? scrollbarSx : undefined}>
        {first}
        {shown.map((item) => (
          <ItemCard key={`${item.kind} ${item.key}`} item={item} {...card} />
        ))}
        {children}
      </Box>
      {!row && drawn.count < items.length ? <div className="mu-more" ref={drawn.end} aria-hidden="true" /> : null}
    </>
  );
}

// What is suggested and is not on the device.
const found = (items, note) => items.map((item) => <FoundCard key={item.key} item={item} note={note(item)} onFind={findToDownload} />);

// What was found, by the name of the artist. A page that is gone back to has
// its rows at once. It is as long as it was then, and opens where it was left.
const likeArtist = new Map();

/** useLikeArtist answers with who is like an artist: { here, away }, of what can be got. An empty name is nobody. */
export function useLikeArtist(name, library) {
  const [, setFound] = useState(null);
  useEffect(() => {
    if (!name || name === UNKNOWN) return undefined;
    let current = true;
    fetchSimilar({ kind: "artist", title: name }).then(
      (items) => {
        likeArtist.set(name, items);
        if (current) setFound(items);
      },
      (err) => console.warn("✨ Could not look for similar artists:", err.message)
    );
    return () => {
      current = false;
    };
  }, [name]);
  const canFetch = useCanFetch(Boolean(name));
  const items = likeArtist.get(name);
  return useMemo(() => {
    const { here, away } = placeLike(library, items || [], MOST_SIMILAR);
    return { here, away: canFetch ? away : [] };
  }, [library, items, canFetch]);
}

// What a search that found nothing was looking for.
const NAMES = { albums: "Albums", artists: "Artists", songs: "Songs", playlists: "Playlists" };

// The orders the albums can be in. They come by name, and those that are the
// same in another order stay by name among themselves.
const ALBUM_ORDERS = [
  { value: "name", label: "A to Z" },
  { value: "artist", label: "By artist" },
  { value: "year", label: "Newest release" },
  { value: "added", label: "Just added" },
];
const ALBUMS_BY = {
  artist: (a, b) => a.artist.localeCompare(b.artist, undefined, { sensitivity: "base" }) || (a.year || 0) - (b.year || 0),
  year: (a, b) => (b.year || 0) - (a.year || 0),
  added: (a, b) => (b.added || 0) - (a.added || 0),
};

/**
 * Shelves is one kind of the music: every album, artist, song or playlist,
 * or those of them a search found.
 * @param {Object} props
 * @param {Object} props.library - What readSongs made.
 * @param {Object} props.kept - What readKept made.
 * @param {"albums"|"artists"|"songs"|"playlists"} props.filter
 * @param {string} props.query - What is searched for, in lower case.
 * @param {Object} [props.found] - What searchMusic found for it.
 * @param {(item: Object) => void} props.onOpen - Opens the page of an album, an artist or a playlist.
 * @param {(item: Object) => void} props.onPlay - Plays it.
 * @param {(event: Object, item: Object) => void} props.onMenu
 * @param {() => void} props.onNewPlaylist
 * @param {Object} props.list - What every SongList is given.
 */
export const Shelves = memo(function Shelves({ library, kept, filter, query, found, onOpen, onPlay, onMenu, onNewPlaylist, list }) {
  const cards = { onOpen, onPlay, onMenu };
  const [order, setOrder] = useOrder("albums", ALBUM_ORDERS);
  const albums = useMemo(() => (ALBUMS_BY[order] ? [...library.albums].sort(ALBUMS_BY[order]) : library.albums), [library, order]);
  if (query) {
    const items = found[filter];
    if (!items.length) return <EmptyState icon={LibraryMusicOutlinedIcon} title="Nothing matches" detail={`No ${filter} match “${query}”.`} />;
    if (filter !== "songs") {
      return (
        <Shelf title={NAMES[filter]} count={items.length}>
          <Cards items={items} {...cards} />
        </Shelf>
      );
    }
    const songs = items.slice(0, MOST_FOUND);
    return (
      <Shelf title={items.length > songs.length ? `Songs · the first ${songs.length} of ${items.length}` : "Songs"} count={items.length > songs.length ? "" : items.length}>
        <SongList songs={songs} source={{ kind: "search", key: query, label: `“${query}”` }} {...list} />
      </Shelf>
    );
  }

  if (filter === "albums") {
    return library.albums.length ? (
      <Shelf
        title="Albums"
        count={albums.length}
        tools={albums.length > 2 ? <SortButton label="Albums in order" options={ALBUM_ORDERS} value={order} onPick={setOrder} /> : null}
      >
        <Cards items={albums} {...cards} />
      </Shelf>
    ) : (
      <EmptyState icon={LibraryMusicOutlinedIcon} title="No albums yet" detail="Songs that say which album they are from are gathered here." />
    );
  }
  if (filter === "artists") {
    return (
      <Shelf title="Artists" count={library.artists.length}>
        <Cards items={library.artists} {...cards} />
      </Shelf>
    );
  }
  if (filter === "songs") {
    return (
      <Shelf title="Songs" count={library.songs.length}>
        <SongList songs={library.songs} source={ALL_SONGS} {...list} />
      </Shelf>
    );
  }
  return (
    <Shelf title="Playlists" count={kept.playlists.length + 1}>
      <Cards items={[kept.liked, ...kept.playlists]} first={<NewPlaylistCard onPress={onNewPlaylist} />} {...cards} />
    </Shelf>
  );
});

// A row in "All" has this many, and the row's name leads to the rest. A
// search there lists this many songs before it.
const MOST_IN_ROW = 12;
const MOST_LISTED = 6;

/**
 * MusicRows is the music in "All", under the videos: a row of each kind, or
 * of each kind that a search found, and the rest a press away.
 * @param {Object} props
 * @param {Object} props.library - What readSongs made.
 * @param {Object} props.kept - What readKept made.
 * @param {string} props.query - What is searched for, in lower case.
 * @param {Object} [props.found] - What searchMusic found for it.
 * @param {(filter: string) => void} props.onMore - Shows one kind of the music, with what was searched for.
 */
export const MusicRows = memo(function MusicRows({ library, kept, query, found, onMore, onOpen, onPlay, onMenu, onNewPlaylist, list }) {
  const cards = { onOpen, onPlay, onMenu };
  const more = (count, filter) => (count > MOST_IN_ROW ? { action: "Show all", onAction: () => onMore(filter) } : null);
  // Only the first few songs show, and a press plays on past them.
  const from = (whole) => ({ ...list, onPlay: (_, index, source) => list.onPlay(whole, index, source) });
  if (query) {
    const songs = found.songs.slice(0, MOST_LISTED);
    return (
      <>
        {found.artists.length ? (
          <Shelf title="Artists">
            <Cards row items={found.artists} {...cards} />
          </Shelf>
        ) : null}
        {found.albums.length ? (
          <Shelf title="Albums">
            <Cards row items={found.albums} {...cards} />
          </Shelf>
        ) : null}
        {found.playlists.length ? (
          <Shelf title="Playlists">
            <Cards row items={found.playlists} {...cards} />
          </Shelf>
        ) : null}
        {songs.length ? (
          <Shelf title="Songs" count={found.songs.length} action={found.songs.length > songs.length ? "Show all" : ""} onAction={() => onMore("songs")}>
            <SongList songs={songs} source={{ kind: "search", key: query, label: `“${query}”` }} {...from(found.songs)} />
          </Shelf>
        ) : null}
      </>
    );
  }

  const { albums, artists, songs } = library;
  const playlists = kept.liked.songs.length ? [kept.liked, ...kept.playlists] : kept.playlists;
  return (
    <>
      {albums.length > 6 ? (
        <Shelf title="Just added music">
          <Cards row items={lastAdded(library, MOST_IN_ROW)} {...cards} />
        </Shelf>
      ) : null}
      {/* A new one is made where all of them are. */}
      {playlists.length ? (
        <Shelf title="Playlists" count={playlists.length} action="Show all" onAction={() => onMore("playlists")}>
          <Cards row items={playlists.slice(0, MOST_IN_ROW)} {...cards} />
        </Shelf>
      ) : null}
      {artists.length > 1 ? (
        <Shelf title="Artists" count={artists.length} {...more(artists.length, "artists")}>
          <Cards row items={artists.slice(0, MOST_IN_ROW)} {...cards} />
        </Shelf>
      ) : null}
      {albums.length ? (
        <Shelf title="Albums" count={albums.length} {...more(albums.length, "albums")}>
          <Cards row items={albums.slice(0, MOST_IN_ROW)} {...cards} />
        </Shelf>
      ) : (
        // A folder of loose songs has no albums to show, so it shows the songs.
        <Shelf title="Songs" count={songs.length} action={songs.length > MOST_LISTED ? "Show all" : ""} onAction={() => onMore("songs")}>
          <SongList songs={songs.slice(0, MOST_LISTED)} source={ALL_SONGS} {...from(songs)} />
        </Shelf>
      )}
    </>
  );
});

const KINDS = { album: "Album", artist: "Artist", playlist: "Playlist", liked: "Playlist" };

function factsOf(item, onOpenArtist) {
  const songs = plural(item.songs.length, "song");
  if (item.kind === "artist") return dotted(item.genre, songs, item.albums.length ? plural(item.albums.length, "album") : "");
  const rest = dotted(item.kind === "album" && item.year ? item.year : "", item.genre, songs, playTime(item.songs));
  if (item.kind !== "album") return rest;
  return (
    <>
      {item.by ? (
        <Box
          component="button"
          type="button"
          onClick={() => onOpenArtist(item.by)}
          sx={{ p: 0, border: 0, background: "none", font: "inherit", fontWeight: 700, color: "#fff", cursor: "pointer", "&:hover": { textDecoration: "underline" } }}
        >
          {item.artist}
        </Box>
      ) : (
        <b>{item.artist}</b>
      )}
      {` · ${rest}`}
    </>
  );
}

// The top of a page: the cover before a blurred copy of itself, what it
// is, and the buttons. It looks like the top of a show's page.
function Hero({ item, here, onPlay, onShuffle, onMenu, onOpenArtist, onAddSongs }) {
  const name = nameOf(item);
  const art = coverUrl(item.kind === "playlist" ? item.covers[0] : item.cover);
  const empty = !item.songs.length;
  return (
    <Box sx={{ position: "relative", overflow: "hidden", borderRadius: "12px", mb: 2 }}>
      <Box
        style={{ backgroundImage: art ? `url("${art}")` : "none" }}
        sx={{
          position: "absolute",
          inset: -40,
          backgroundSize: "cover",
          backgroundPosition: "center",
          filter: "blur(28px) saturate(1.4)",
          opacity: 0.7,
          ...(art ? null : { background: (theme) => `linear-gradient(135deg, ${theme.palette.activity.paused}, ${theme.palette.primary.dark})`, opacity: 0.35 }),
        }}
      />
      <Box
        sx={{
          position: "absolute",
          inset: 0,
          background: "linear-gradient(90deg, rgba(18,18,18,0.9) 0%, rgba(18,18,18,0.55) 55%, rgba(18,18,18,0.3) 100%)",
        }}
      />
      <Box
        sx={{
          position: "relative",
          display: "flex",
          alignItems: "flex-end",
          gap: 2.5,
          p: 2.5,
          "& .mu-art": { flex: "0 0 auto", width: 148, boxShadow: "0 8px 24px rgba(0, 0, 0, 0.5)" },
          "& .hero-name": { fontSize: "1.75rem", fontWeight: 700, lineHeight: 1.15, overflowWrap: "anywhere" },
          [NARROW]: { gap: 1.5, p: 1.5, "& .mu-art": { width: 96 }, "& .hero-name": { fontSize: "1.25rem" } },
        }}
      >
        <ItemArt item={item} />
        <Box sx={{ minWidth: 0, flex: "1 1 auto" }}>
          <Typography sx={{ ...labelSx, color: "rgba(255, 255, 255, 0.75)" }}>{KINDS[item.kind]}</Typography>
          <Typography component="h2" className="hero-name">
            {name}
          </Typography>
          <Box sx={{ mt: 0.75, fontSize: "0.8125rem", color: "rgba(255, 255, 255, 0.75)" }}>{factsOf(item, onOpenArtist)}</Box>
          <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 1, mt: 1.75 }}>
            <Button
              variant="contained"
              disabled={empty}
              startIcon={here === "playing" ? <PauseRoundedIcon /> : <PlayArrowRoundedIcon />}
              onClick={() => onPlay(item)}
              sx={{ ...primaryPillSx, px: 2 }}
            >
              {here === "playing" ? "Pause" : "Play"}
            </Button>
            <Tooltip title="Play it shuffled">
              <span>
                <IconButton
                  aria-label={`Play ${name} shuffled`}
                  disabled={item.songs.length < 2}
                  onClick={() => onShuffle(item)}
                  sx={{ p: 0.75, border: "1px solid rgba(255,255,255,0.25)" }}
                >
                  <ShuffleRoundedIcon fontSize="small" />
                </IconButton>
              </span>
            </Tooltip>
            {item.kind === "playlist" ? (
              <Button
                variant="outlined"
                startIcon={<AddRoundedIcon />}
                onClick={onAddSongs}
                sx={{ ...pillSx, px: 1.75, color: "#fff", fontWeight: 600, borderColor: "rgba(255, 255, 255, 0.25)" }}
              >
                Add songs
              </Button>
            ) : null}
            {item.link ? (
              <Button
                variant="outlined"
                href={item.link}
                target="_blank"
                rel="noopener noreferrer"
                endIcon={<OpenInNewRoundedIcon />}
                aria-label={`${name} on Apple Music`}
                sx={{ ...pillSx, px: 1.75, color: "#fff", fontWeight: 600, borderColor: "rgba(255, 255, 255, 0.25)", "& .MuiButton-endIcon > svg": { fontSize: 15 } }}
              >
                Apple Music
              </Button>
            ) : null}
            {item.kind === "liked" ? null : (
              <Tooltip title="More">
                <IconButton aria-label={`${name} actions`} onClick={(event) => onMenu(event, item)} sx={{ p: 0.75, border: "1px solid rgba(255,255,255,0.25)" }}>
                  <MoreHorizRoundedIcon fontSize="small" />
                </IconButton>
              </Tooltip>
            )}
          </Box>
        </Box>
      </Box>
    </Box>
  );
}

const EMPTY = {
  liked: ["No liked songs yet", "Press the heart on a song and it lands here."],
  playlist: ["Nothing on this one yet", "Press Add songs and pick a few."],
};

// The other albums on the device by the artist of one. A collection that the
// artist is only on is not by them.
const othersBy = (album, library) => library.byArtist.get(album.by.toLowerCase())?.albums.filter((other) => other !== album && other.by.toLowerCase() === album.by.toLowerCase()) || [];

// Who else to listen to, on the page of an artist or an album, and what else
// there is by the artist. `own` is what of that is on the device and is not
// on the page already.
function SimilarArtists({ name, own, library, ...cards }) {
  const { here, away } = useLikeArtist(name, library);
  const artists = away.filter((item) => item.kind === "artist").slice(0, Math.max(4, MOST_SIMILAR - here.length));
  const albums = away.filter((item) => item.kind === "album");
  if (!here.length && !artists.length && !own.length && !albums.length) return null;
  return (
    <Box sx={{ mt: 3 }}>
      {here.length || artists.length ? (
        <Shelf title="Similar artists">
          <Cards row loose items={here} {...cards}>
            {found(artists, () => "Not here yet")}
          </Cards>
        </Shelf>
      ) : null}
      {own.length || albums.length ? (
        <Shelf title={`More by ${name}`}>
          <Cards row loose items={own} {...cards}>
            {found(albums, (item) => item.year || "Not here yet")}
          </Cards>
        </Shelf>
      ) : null}
    </Box>
  );
}

/**
 * Collection is the page of an album, an artist, a playlist or the liked
 * songs.
 * @param {Object} props
 * @param {Object} props.item - What the page is of.
 * @param {""|"playing"|"paused"} props.here - Whether it is what plays now.
 * @param {string} props.backLabel
 * @param {() => void} props.onBack
 * @param {(item: Object) => void} props.onOpen
 * @param {(name: string) => void} props.onOpenArtist
 * @param {(item: Object) => void} props.onPlay - Plays it, or holds it when it plays.
 * @param {(item: Object) => void} props.onShuffle
 * @param {(event: Object, item: Object) => void} props.onMenu
 * @param {() => void} props.onAddSongs - For a playlist.
 * @param {(paths: string[]) => void} props.onArrange - The songs of a playlist were put in another order.
 * @param {Object} props.library - What readSongs made.
 * @param {Object} props.list - What every SongList is given.
 */
export const Collection = memo(function Collection({ item, here, backLabel, onBack, onOpen, onOpenArtist, onPlay, onShuffle, onMenu, onAddSongs, onArrange, library, list }) {
  const source = { kind: item.kind, key: item.key, label: nameOf(item) };
  // A playlist, and an album by several artists, are not by anyone.
  const artist = item.kind === "artist" ? item.name : item.by;
  return (
    <>
      <BackButton label={backLabel} title={nameOf(item)} onClick={onBack} />
      <Hero item={item} here={here} onPlay={onPlay} onShuffle={onShuffle} onMenu={onMenu} onOpenArtist={onOpenArtist} onAddSongs={onAddSongs} />
      {item.kind === "artist" && item.albums.length ? (
        <Shelf title="Albums">
          <Cards row items={item.albums} onOpen={onOpen} onPlay={onPlay} onMenu={onMenu} />
        </Shelf>
      ) : null}
      {item.kind === "artist" ? (
        <Typography component="h3" sx={{ ...shelfTitleSx, mb: 1 }}>
          Songs
        </Typography>
      ) : null}
      {item.songs.length ? (
        <SongList
          songs={item.songs}
          source={source}
          numbered={item.kind === "album"}
          by={item.kind === "album" ? item.artist : ""}
          onArrange={item.kind === "playlist" && item.songs.length > 1 && item.songs.length <= MOST_ARRANGED ? onArrange : undefined}
          {...list}
        />
      ) : (
        <EmptyState icon={LibraryMusicOutlinedIcon} title={EMPTY[item.kind]?.[0] || "Nothing here"} detail={EMPTY[item.kind]?.[1]} />
      )}
      {artist && artist !== UNKNOWN ? (
        <SimilarArtists name={artist} own={item.kind === "album" ? othersBy(item, library) : []} library={library} onOpen={onOpen} onPlay={onPlay} onMenu={onMenu} />
      ) : null}
    </>
  );
});
