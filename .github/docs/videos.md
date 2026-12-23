# Videos

A video goes into the library as soon as it has arrived. It stays in the
folder it was downloaded or copied to, under the name it came with, so
**Files** shows it where you would look for it. The library reads the title,
season and episode from that name, and posters, plots and ratings come from
[The Movie Database](https://www.themoviedb.org) by that title when a token for
it is set (see [Configuration](configuration.md)). Only the title, the year and
the number of the episode are sent. What was found is kept on the device and
asked for again within six months, as The Movie Database wants it. A name you
gave a video yourself stays.

## Films, shows and seasons

Nothing has to be renamed or sorted for the library. A download stays in the
folders it came in, and a drive stays as you sorted it. What each video is, is
read from its name, its folders, and what lies beside it:

- **An episode** says its season and episode, as `S01E02`, `1x02` or `1e02`.
  When the name only says which episode it is, the show is the folder's:
  `Seinfeld/Season 1/S01E02.mkv` and `Seinfeld/Season 1/02 - The Stakeout.mkv`
  are both the second episode of Seinfeld. A season's folder can be called
  `Season 1`, `S01` or just `1`, or carry the show's name, as in
  `Seinfeld.S01.1080p.BluRay`.
- **An episode numbered after its show** is one too: `Death Note - 01 -
  Rebirth`, `Beast Wars - 101 - The Web` (season 1, episode 1), `Berserk ep
  01` and `E17 Autobot Spike`, in the folder of that show.
- **A show's folder** is one in which most of the episodes are of one show
  that the folder is named for. Everything in it belongs to that show. A file
  that shortens the name is still that show's: `ATHF S01E01` in `Aqua Teen
  Hunger Force`, or `crypt.s5.e08` in `Tales From The Crypt`. A show of its
  own that lies in there, such as a spin-off, stays one.
- **Specials** are in a Specials season of their show, after the others: a
  video named as season 0 or episode 0, as `S00E07` or `S03E00`, one in a
  folder such as `Specials`, `Shorts`, `Extras` or `OVA`, and whatever else
  is in a show's folder without being an episode: its deleted scenes, its
  featurettes, and the film of it. A special goes by the name its file gives
  it.
- **A film** is everything else. A number in its name makes no episode of it:
  `Toy Story 3` and `Ocean's 11 (1960)` are films. Its name ends at its year,
  as in `Kick-Ass 2 (2013) HDRip XviD-MAXSPEED` and `Her [2013] DVDScr`, and
  what describes the copy is left out: `CAM`, `UNRATED`, `Special Edition`. A
  film alone in a folder that is named for it goes by the folder's name when
  its own says little, as `Taxi Driver (1976)/TaxiDriver720pmkv.mkv` does.
- **An episode's title** is the one The Movie Database has for its number,
  unless the file says it is another episode: the halves of an episode that
  was cut in two, as `101a - Slumber Party Panic` and `101b - Trouble in Lumpy
  Space`, keep their own, and so does an episode of a show that is numbered
  otherwise there.

A show spelled in more than one way, as `Key.and.Peele` and `Key.And.Peele`,
is one show, under the name The Movie Database has for it once that is known.
When a new version reads a video better than the one before, what is saved
about it is put right. The file keeps its name.

## The same video more than once

A library made of several drives and of downloads often has a video twice: a
season on two drives, or a film that was downloaded again in a sharper
picture. The library lists it once and plays the best copy: the biggest,
which is as a rule the sharpest, after those in an old kind of file such as
AVI. Where you left off is kept for the video, whichever copy played, and
taking the video out of **Continue watching** forgets it for every copy.

A video's page says how many copies there are. For an admin it lists them
with the folder each is in and its size. **Watch this one** makes another copy
the one the library lists and plays, and any copy can be deleted there,
the one you watch too. Nothing is deleted by itself. Deleting the copy you
watch, there or from the video's menu, has the next one take its place.

The copy you pick is kept in `picked-copies.json` in the data folder. It
follows its file when the file is renamed, converted or moved to a drive, and
is forgotten when the file is deleted.

Two files that only share a number are no copies: the halves of an episode,
the discs of a film, as `Disc 1` and `Disc 2`, and two episodes whose files
say they are different ones.

## In the library

Videos that an earlier version moved into its own library folder stay there
and are still listed.

The library is in alphabetical order by the first word that is not "the",
"a" or "an", so "The Matrix" is under M. Next and Previous in the player
follow the same order. **Shows** and **Movies** can also be listed by the year
they came out or by rating, which changes only what the library shows.

A movie's picture opens its page: the plot, the rating, a link to IMDb, how
sharp the picture is, which languages and subtitles it has, its size, what it
is stored on, and where it plays. With a mouse, the play button on the picture starts it right away. A show's
picture opens its own plot, its seasons and episodes, and an episode there, or in what a
search found, opens a page of its own with the same things about that episode.
The seasons are a row of their posters, and on a phone a row of their names, which leaves the screen to the episodes.
The cards under **Continue watching** work the same way: the play button
carries on, and the rest of the card opens the movie or the show. The way back
leads to where you were: on the shelves, in the show, or in what you searched
for.

A long shelf is drawn a part at a time: the first sixty, and more as you
scroll toward the end of them, so a phone never has hundreds of posters to lay
out at once. The shelves and lists show a small copy of each picture, 600
pixels on its longer side, and a page of its own shows the whole one. The
device makes the small copies itself, a few at each pass and any other the
moment it is asked for, and keeps them in `poster-thumbs` in its data folder,
never beside a video. A picture that is small already is sent as it is.

After a restart the library is back within seconds. Your own folders are
listed first, as they are. What the device found out about each video in the
download folders, such as its length and whether a browser plays it, is kept
in `video-probes.json` in its data folder, so only a video that is new or has
changed is looked at again.

For an admin, the button with three dots changes the name, looks up the
poster, plot and rating again (which leaves the file's name as it is), switches the sound a video starts with,
[moves it to a USB drive](usb-drives.md#moving-to-a-drive), converts, or
deletes.

Deleting a video deletes its file, with its poster, its subtitles and the
other files under its name. Its folder goes too when nothing else is left in
it but what a download brings along, such as a sample, an `.nfo` or a
tracker's note. A folder that holds anything else, such as photos, stays as it
is, and so does one a download is still filling.

## What plays where

A browser plays MP4 with H.264 or HEVC video and AAC or MP3 sound. A
[TV plugged into the Pi](tv.md) plays everything, with the sound it came with.

Most videos that are something else play in a browser too, without being
converted and without asking:

- **Repackaged as you watch.** When the picture is H.264, HEVC or AV1, which
  is what most MKV files hold, the device sends the video as MP4 while you
  watch it: the picture untouched and the sound as stereo AAC. This is how
  Safari on an iPhone plays an MKV, and how any browser gets the sound of a
  video whose sound is Dolby or DTS. Nothing is written to disk, the picture
  is not re-encoded, and the audio menu still picks the language. It needs
  ffmpeg on the device, and on an iPhone, iOS 17.1 or later.
- **AV1 needs a device that can decode it.** An iPhone 15 Pro or newer does,
  as do most phones and laptops made since 2023. An older iPhone has no AV1
  decoder in any browser, so there an AV1 video is still offered for
  converting.
- **As the file is.** Chrome and Edge open an MKV or WebM themselves when
  they play its picture (H.264, HEVC, VP9 or AV1) and its sound, so those are
  played straight from the file.

A video whose picture no browser plays is offered for converting.

## Converting

A video a browser cannot play is converted when you ask: the player asks when
you play such a video in a browser, and a video's settings in the library have
**Convert for browsers**.

To convert a whole season, open the show, press the three dots beside its
seasons, and pick **Convert all episodes**. The three dots beside the show's
play button do the same for every season. Episodes that already play in every
browser, or are already in line, are left alone, and the rest are converted
one at a time, first episode first.

- A video stays in the library while it waits and while it is converted, and
  is marked there as such. The TV plays it as it is meanwhile, and so does a
  browser that can. Its name can be changed again once it is done.
- The converted MP4 takes the original's place, or, with **Keep the original
  too**, sits beside it. A video that is there in both forms is one
  video in the library: a browser plays the MP4 and the TV plays the original.
- Conversion uses the Pi's hardware encoder when the board has one and falls
  back to software when it does not.
- `LIVINGROOM_CONVERT=always` in the server's environment converts every such
  file as it arrives instead.
- Only a video that was asked for is in the **Conversions** queue. Drag a row
  there by its grip to change the order. See [The dashboard](dashboard.md#downloads-and-conversions).
- A video that could not be added to the library, because its file is damaged
  for example, is listed there apart from the conversions, with what went
  wrong and a button to try again.
- A converted video is saved beside the file it was made from, under the same
  name with `.mp4` at the end.

## Watching

The player remembers where you stopped, also when you press Stop, which
closes the player. A film watched past 96% is marked as watched and leaves
**Continue watching**, where any card can also be removed by hand. The shuffle
button in the library plays something at random. The controls and the keys are
those of [every player](dashboard.md#the-players).

When an episode ends, the next one starts after ten seconds. When a film ends,
the player shows what is like it; see [Suggestions](suggestions.md).

Downloads and saved videos can live on a USB drive; see
[USB drives](usb-drives.md).
