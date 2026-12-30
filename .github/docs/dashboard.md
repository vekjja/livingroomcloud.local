# The dashboard

The dashboard is where everything is opened: the library of videos and music,
the player, files, torrent search, downloads, conversions, logs, a terminal, the
system monitor, and settings. Each of these is an app. It works like a desktop on a
computer and like an app on a phone.

## On a computer

The toolbar along the top works as a taskbar does. Pressing an app's
button:

- opens its window when it is not open,
- brings the window to the front when it is behind another,
- minimizes it when it is already in front, and brings it back when pressed
  again.

A filled button is an app whose window is showing. A dot under a button is
an app that is open but minimized. A player's button takes the color of what
it is doing: playing or paused. Hold a button to drag it to another place on
the toolbar.

A window is moved by its title bar and resized by its edges and corners. The
three buttons at its right end minimize it, maximize it, and close it. A
double click on the title bar also maximizes it and puts it back. Windows
stay where they were put, at the size they were given, in that browser.

Behind the windows, the desktop has the logo in 3D. Where it shows, it turns
while the pointer is over it and spins when pressed, and it stays still for
anyone whose system asks for less motion.

Videos and music share one **Library** and one **Player**, as one of them plays
at a time. On a computer the player is a card over the windows, and has no
window of its own.
The **Player** button shows it and puts it away, and what plays carries on
while it is away. Its stop button ends what plays, and the card with it.

### The player card

The card is on top of everything but a dialog. Drag it by anything that is not
a button, and pull its edges and corners to resize it. Small, it has the name,
the time line and the buttons. Made taller, it also has the picture: the video
itself, the cover of the album, or the poster of what is on the TV. Pressing
the name opens what plays in the library. That browser remembers where the
card was, and how big for a video, for music, and for the TV.

A small card has the picture beside the name: the cover of a song, which
opens its album, or the video itself, still playing, which makes the card
big enough for the picture again.

The music's card and the video's are laid out alike. The buttons that move
are in the middle. The volume and the button for the TV are on the right,
and stay there on the narrowest card. What there is to choose is on the left:
the speed, the sound track and the subtitles of a video, or the heart of a
song. The card keeps that layout while the TV plays what it shows.

The button with the dots has everything the player can do, also what a narrow
card has no room for. The buttons beside it open a panel next to the card:
the lyrics and the queue for music, and what is like the video for a video.

One card shows at a time. What plays in the browser comes first, and a card
with nothing on makes way for the remote of what the TV plays.

Drag it out of the page, or press its pop-out button, and it goes into the
browser's picture-in-picture, which stays on top of every other program. A video
goes there itself. Music and the TV have a card with the cover or the poster, the
name, and how far it is. The buttons on it are the browser's: play, the previous
one, and the next one. Closing it brings it back.
The button is there in browsers that let a page do this, such as Chrome and Edge.

## On a phone

One app fills the screen. The bar along the bottom has four apps, to start
with **Player**, **Library**, **Search**, and **Downloads**, and **More** for
the rest. There are no windows to arrange.

The player is the **Player** tab: the same card, as the page, with the picture
over the controls. Its panel opens over the picture. What plays carries on
while another app is open, and the tab's color says whether it plays.

While something plays and another app is open, it has a row over the tabs:
its picture and name, how far it is, play, and the next one. The app ends
above it, so it covers nothing. Pressing the name opens the player. The
picture of a song is its cover, which opens the album. The picture of a video
is the video itself, small and still playing, which opens the player. What
the TV plays has the same row, marked **On the TV**.

A phone held on its side stays a phone, with the tabs along the bottom.

In the library the search and the filters slide away while you scroll down,
so the shelves have the screen, and are back as soon as you scroll up. The
phone's own Back, its button or the swipe from the edge, closes the page in
front and stays in the dashboard.

Pressing the tab of the app that is already showing takes it back to where it
starts. In the library that is the shelves, from the top, with the search
cleared.

The last tab is the logo, which spins when pressed and opens **More**: the
apps that are not on the bar, with what plays on top of them. While it is up, hold an app and drag it onto a
tab to swap the two, or along its row to move it there. A phone and a
computer each keep their own order.

## The name of the device

The device's name is at the top of **Settings** and **System**, and is the
title of the browser tab. A new device is called Living Room. An admin
renames it by pressing the name at the top of **Settings**: Enter or tapping
somewhere else keeps the new one, and Escape puts the old one back. A name can
be anything up to 40 letters, such as "Someone's New Cloud".

The name makes the device's network name, `someonesnewcloud`: its letters and
digits, without spaces, accents or anything else, and with any hyphen you
typed. That is the machine's host name, and its address at home:
`http://someonesnewcloud.local`.
**Renaming changes the address at home.** The old one stops working, so
bookmarks to it and anything that reaches the machine by it, such as SSH or
`pnpm deploy`, need the new one. While a new name is typed, the line under it
says what the address becomes. A page that was opened at the old address
offers to open the new one, where you sign in again.

The name only changes while remote access is off. Turning remote access on
checks the network name with livingroom.cloud, where no two devices go by one,
and the device's address there is that name:
`https://someonesnewcloud.device.livingroom.cloud`. A name another device
has already is refused, and remote access stays off until the device has a
name of its own.

## Notifications

Messages about what just happened come down from the top, under the bar of
apps on a computer and at the top on a phone, and slide back up after a
few seconds. The newest is on top. Holding the pointer over one keeps it there.
On a phone, a swipe up or to the side sends it away. When the device cannot be
reached for more than a moment, a message says so, and another when it is back.

## The players

Videos, music, and [the TV](tv.md) have the same controls in the same places:
the previous one, play, and the next one in the middle, the time line with how
far it is and how long it is, and the volume and the screens beside them. The
volume button pops out a slider, with the button that mutes under it. A
video has ten seconds back and forward. Music has shuffle and repeat.

The name of what plays leads to its page in the library.

**Play on another device** lists the Chromecasts, TVs and speakers on your
network, and sends what plays to one of them. See
[Playing on another device](casting.md).

While a video loads, the logo turns over the picture, and how fast it turns
says how the loading goes: slowly while nothing has come yet, faster as the
video comes in, and a quick burst as it starts. One that has waited long
turns slowly, as a poor connection is slow. It does not turn for anyone whose
system asks for less motion.

One of them plays at a time in a browser. Starting a video ends the music, and
starting music ends the video. The place in a video is saved, so it is under
**Continue watching**. They share one volume, which the browser
remembers. An iPhone sets the volume with its side buttons only, so there the
players can just mute.

The same keys work while the card has the keyboard, as it does when it opens
or is pressed: Space or K plays and pauses, the arrows
left and right skip ten seconds, N and P go to the next one and the one before,
M mutes, and F fills the screen with a video. The arrows up and down change the
volume.

## The library

**Library** has the videos and the music. One row under the search picks what
it shows: **All**, or one kind of it, **Shows**, **Movies**, **Albums**,
**Artists**, **Songs** or **Playlists**. A kind there is nothing of is left
out, and a library with a single kind has no row at all. The browser remembers
which was picked last.

**All** is what to continue watching, then a row each of shows, movies, the
music that was just added, playlists, artists, and albums. A row holds the
first twelve, and its name, with how many there are beside it, leads to all of
them. A kind on its own is a grid of every one. **Shows**, **Movies** and
**Albums** can be put in another order with the button at the end of their
name: by name, by the year they came out, by rating for videos, and for albums
by artist or by when they were added. The browser remembers the order.

The slider beside the search makes the posters and covers bigger or smaller,
so a row holds more of them or fewer. The browser remembers the size. On a
phone the slider pops out of a button beside the search, and the search and
the row under it slide away while you scroll down, and are back as soon as you
scroll up.

With a mouse, a card shows a play button and a menu button while the pointer
is on it, and a right click opens the menu too. On a touch screen a press on a
card opens its page, which has the button that plays it, and a long press
opens its menu, which for an album, an artist or a playlist starts with
**Play**. The cards under **Continue watching** keep their play button, and
all of an episode's picture plays the episode.

A page has its way back at the top, where it stays while the page scrolls.
It says where it leads, and once the page's own name has scrolled away, it
says that name.

One search finds everything in **All**, and only that kind when a kind is
picked. When nothing of the kind matches and something else does, the library
says so and offers to show it. What a search finds is in the same place a page
opens, and **Back** returns to it. **Videos** and **Music** on an empty player
open the library at that part of it.

## Music

The music is the songs in the music folder: albums with their covers,
artists, playlists, and every song. A search finds all four. Pressing
an album, an artist, or a playlist opens its page, and pressing a song plays
the list it is in from that song. The shuffle button beside the search plays
all your music in random order under **Songs**, and an album, an artist or a
playlist at random when one of those is being looked at.

A long list of albums, artists or songs is drawn a part at a time: the first
sixty, and more as you scroll toward the end of them, so a phone never has a
whole library of thousands to lay out at once.

An album on several discs is one album. Its page lists the songs disc by disc,
and it plays from one disc into the next. Discs that are named as albums of
their own, such as `Gold [CD1]` and `Gold [CD2]`, are put together.

Songs in one folder that name one album are one album, even when their tags
disagree about whose it is: a compilation whose songs each name their own
artist as the album's, or an album that names its artist in more than one
way. Two artists who each have an album of the same name in one folder, as
two "Greatest Hits", keep an album each, unless the two are one artist
written twice, as "Carrie Underwood" and "Carry Underwood".

Tags are written by many hands, so an album's folder is read as a whole:

- Spellings of one name, as "Blink 182" and "Blink-182", are one album, under
  the spelling most of its songs have.
- A name that was cut off at thirty letters, as old tags were, is the whole
  name that another song in the folder has.
- A website's address or "Unknown" in place of an album is no album.
- A song that names no album is of the folder's album, when more than half of
  the folder's songs name one.
- Two names that begin alike stay two albums when each has its own first
  track, as "Use Your Illusion I" and "Use Your Illusion II".

The name you give an album yourself always stays.

A picture in a folder, such as `cover.jpg` or `folder.jpg`, is the cover of
the album the folder is of, for the songs that have no picture inside. In a
folder of loose songs from many albums it is no song's cover: each has its
own, or the one the store finds, or a tile with its initials.

**Music does not stop at the end of a list.** After an album comes the
artist's next one, by year, after the last of those the next artist, and after
a playlist the next playlist. The queue says what comes then. Repeat plays the
list, or the song, again instead.

What a song is called, who it is by, and which album it is from are read from
its tags, with the cover inside it. A song with no tags is named after its
file and its folders: `Artist - Title.mp3`, `Artist/Album/01 Title.mp3`, or
the long names of a download, such as `Artist - Album (1993) [FLAC]/Artist -
Album - Disc 1 - Track 4 - Title.mp3`. The files themselves are never renamed.
For an admin the menu of a song, an album, or an artist puts a wrong name
right. That is kept beside the files, and the tags stay as they are.
A song that is downloading joins the library when its own file is complete,
so an album fills in song by song.
A picture called `cover`, `folder`, or `front` in a folder is the cover of the
songs in it that have none of their own. The folder is read the first time
the app is opened, which takes a while for a large collection, and only new
and changed files after that.

What is still missing is asked of the
[iTunes Search API](https://performance-partners.apple.com/search-api), as
The Movie Database is asked about videos: the album, year, and genre of a song
that names no album, and the cover of an album that has none. A song's own tags
and covers are never replaced. Only the artist with the song's or the album's
name is sent, a few questions a minute, and each answer is kept on the
device so it is asked once. An album or artist that was found has an
**Apple Music** button on its page. `musicLookup` in the
[configuration](configuration.md) turns this off.

What you play from the library is in the player card, with its queue in its
panel. The system's own controls work too: the lock screen, a
headset's buttons, and a keyboard's media keys.

- **Lyrics** on the player card shows the words of the song that plays. Where
  the time of each line is known, the line being sung is lit and kept in the
  middle, and pressing a line plays from there. The words are taken from a
  `.lrc` or `.txt` file beside the song with the song's name, then from
  inside the song, and then asked of [LRCLIB](https://lrclib.net), which is
  free and needs no account. Only the song's name, artist, album and length
  are sent, the answer is kept on the device so each song is asked about
  once, and `musicLookup` turns the asking off.
- The heart on a song puts it in **Liked Songs**.
- A song's menu has **Play next**, **Add to the queue**, and **Add to a
  playlist**. Albums, artists, and playlists have the same menu for all of
  their songs, on their cards and on their pages.
- **New playlist** asks for a name and then for songs. **Add songs** on a
  playlist's page adds more, and its songs are dragged into order by their
  grips. The queue can be made into a playlist as well.
- For an admin the same menu deletes a song, an album, or everything by an
  artist, files and all. The folder goes too when nothing is left in it but
  covers and what else came with the songs.
- It also has **Move to a drive** while a USB drive is plugged in, and the
  button beside the search moves all the music on the device. Likes, playlists
  and names that were put right stay with the songs. See
  [USB drives](usb-drives.md#moving-to-a-drive).
- **Play on the TV** is on the player card, and in the menu of
  a song, an album, an artist, or a playlist, when a TV is plugged in.
  While the TV plays music, what is picked next plays there too, until the
  TV is stopped. The card stays the music's: the lyrics follow the TV, the
  heart still likes the song, and the same button, now lit, is **Listen here
  instead**, which plays the song in the browser from where the TV was.
- The queue in the player is what plays next: first the songs that were asked
  for, then the rest of the album or playlist, and who is similar to the
  artist that plays.

Liked songs, playlists, and what was played last are kept on the device, one
set for everybody who uses it. Deleting a playlist never deletes a song.

Music can live on a [USB drive](usb-drives.md). What to play next is under
[Suggestions](suggestions.md).

## Downloads and conversions

Each row in **Downloads** and in **Conversions** has a grip at its left edge.
Drag it to move the row to another place in line.

One download runs at a time: the first in line. When it is done the next one
starts by itself, and dragging another to the front starts that one instead.

**Downloads** has one button at the top that pauses and resumes it, beside
the download speed, which stay in view while the list scrolls. Pausing what
is downloading pauses the whole line, also after a restart. It goes on when
that download is resumed, stopped, or deleted, or when another is started,
which then passes the paused one over. Each download has its own **Stop**,
which also deletes what has not finished downloading, and **Delete**, which asks first. Videos
of that download that already finished stay in the library either way. A
stopped download has **Start again** in place of Stop.

Press a download to see its files, each with its size and how far along it
is. Press it again to fold it away.

A download with several videos, such as a season, fetches them together, in
the order of their names: episode 1 has the most of the bandwidth, episode 2
the next most, and the rest share what is left. So episode 1 comes first, and
the connection never sits idle while its last pieces trickle in. Each video
is in the library within a few seconds of finishing, while the rest carry on:
its line then reads **In your library**. It stays in the download's folder,
where **Files** shows it. Subtitles and other small files come along with the
first video.

**Conversions** lists only videos that were asked to be converted. A video
that is still downloading is not in it. A video that could not be added to
the library is shown below the conversions, with the reason and a button to
try again. The library shows at
its top how many videos are converting, which opens Conversions.

## Files

**Files** opens at the list of disks: the Pi's own, and any USB drive that is
plugged in. A file or folder is moved by dragging it onto a folder in the
list or onto one of the folders in the path above it, or with **Move to…** in
its menu, which also works on a phone. Things are moved within one disk, and
nothing that is already there is replaced.

The eye button shows hidden files, the ones whose names start with a dot, so
that what a computer or a camera left on a drive can be cleared away. It is
there for an admin, and each browser remembers its own setting. Through
[remote access](remote-access.md) it asks for
[the terminal's password](passwords.md#the-terminals-password). The places
where keys and passwords are kept, such as `.ssh` and the server's own
settings, are never shown or opened, with the button on or off.

## Terminal

**Terminal** is a shell on the Pi, for an admin. It runs as the account the
server runs as.

- **It is off until you switch it on**, under **Settings › Security ›
  Terminal**. While it is off there is no Terminal app, and the Pi opens a
  shell for nobody. Switching it on takes an admin at home, at the Pi's own
  address: through livingroom.cloud it can only be switched off. Switching it
  off closes the shells that are open. A Pi whose terminal already had a
  password when this switch arrived keeps its terminal on.

- **`sudo` works**, with that account's password, as it does over SSH. Each
  terminal asks for it by itself: a password given in one window, or over
  SSH, does not open the others. A Pi set up before this was allowed says
  that `sudo` is switched off when a terminal opens: run `pnpm provision`
  once to turn it on.
- **It is safest behind a password.** Without **Settings › Security › Require
  password**, everyone on the network is an admin, and the terminal gives
  each of them a shell. The dashboard says so before it opens one, and
  **Proceed anyway** goes on. It then only opens at the device's local
  address, such as `livingroom.local` or its IP number, so that a website
  cannot pose as the dashboard.
- **It can have a password of its own**, under **Settings › Security ›
  Terminal**, which it then asks for each time. See
  [the terminal's password](passwords.md#the-terminals-password).
- **It is for the home network**, until it has that password. With one, it
  opens through [remote access](remote-access.md) too.
- **The shell outlives the window.** A phone that locks, a page that is
  loaded again, or a connection that drops comes back to the same shell and
  to what it printed in the meantime. A shell that nobody has come back to
  for 15 minutes is ended, and so is one whose window is closed. Four can run
  at once.

Ctrl+C stops what is running, and copies instead when text is selected. On a
phone a row of extra keys sits under the terminal: Esc, Tab, Ctrl, Alt, the
arrows, and Ctrl+C on a key of its own. Dragging a finger up or down goes
through what was printed, dragging sideways moves the cursor, and a pinch
changes the size of the text. The keyboard button in the title bar shows the
same keys on a computer, and the menu beside it has copy, paste, and
**Keys and gestures**. **Fit 80 columns** in that menu makes the text the
size at which the window holds 80 columns and 24 rows, which programs such as
`btop` need.

The terminal's font is FiraMono Nerd Font Mono, which comes with the
dashboard, so the icons of a prompt such as oh-my-posh or starship show on
every device, with or without the font installed and with or without the
internet.

At home the server speaks HTTP, so what is typed in the terminal crosses the
network unencrypted, as a [password](passwords.md) does. Do not type secrets
into it on a network you do not trust. Through livingroom.cloud it is
encrypted on the way there and on the way from there, and the relay in between
passes it on.

## While the TV plays

See [Playing on the TV](tv.md#the-remote): the player for what is on the TV
shows the TV's controls, and when that player is out of sight the same
controls float at the bottom, above the windows, or above the bar on a phone.
