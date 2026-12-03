Living Room Cloud
=================

A personal media server for a Raspberry Pi. Plug it in, open
`http://livingroomcloud.local` from a phone, laptop, or TV browser on the same
network, and play the videos and music you have put on it.

Everything runs on the Pi: there is no account and no cloud service. The
dashboard is a board of cards. Open the ones you use, drag and resize them, and
the layout is remembered.

What it does
------------

**Video library and player.** Copy or upload your own video files and they
show up as a library with posters, grouped into films and into shows by season
and episode. A file the browser cannot play directly is converted in the
background with ffmpeg, using the Pi's hardware encoder when it has one.
The player remembers where you stopped, switches between audio tracks, and
shows subtitles.

**Music player.** Plays the MP3, FLAC, M4A, AAC, OGG, and WAV files in your
music folder, with shuffle and repeat. Music keeps playing while you use the
rest of the dashboard.

**File browser.** Upload files from the device you are holding, make folders,
rename, and delete. USB drives plugged into the Pi show up next to the built-in
storage.

**Torrent downloader.** Search for a torrent, choose which of its files you
want and where they go, and watch the queue: progress, speed, pause, resume,
and priority. Downloads are handled by qBittorrent on the Pi. Use it for files you
have the right to download, such as Linux images and freely licensed media.

**Wi-Fi setup.** Join a network from the dashboard, or turn the Pi into its own
access point so devices can connect to it directly where there is no router.

**System cards.** Processor, memory, network, and storage use at a glance, a
log viewer, and a queue of the video conversions in progress.

**Updates from the dashboard.** The Pi finds new releases on its own and offers
to install them. System packages can be updated from the same screen.

**Optional sign-in.** Turn on a username and password in Settings to keep the
dashboard private on a shared network.

How it is built
---------------

| Part | What it is |
| --- | --- |
| `server/` | The server, one Go binary. Serves the dashboard, the API, and the media streams. |
| `src/` | The dashboard, a React app built with Material UI. |
| `ansible/` | Provisioning for a fresh Raspberry Pi OS install: packages, Wi-Fi, PostgreSQL, qBittorrent, firewall, and the systemd units. |
| `scripts/` | Build helpers, including the release bundle. |

On the Pi the server uses ffmpeg to convert video, PostgreSQL to hold the video
catalog and resume positions, and qBittorrent for downloads. Posters and
descriptions come from OMDb when an API key is set.

It runs on a Raspberry Pi 5, a Pi 4, or a Pi Zero 2 W.

Running it on your computer
---------------------------

You need Go, Node.js, and pnpm. ffmpeg and PostgreSQL are optional: without
them the server still runs, but videos are not converted and the library has no
saved details.

```sh
pnpm install
pnpm dev
```

This starts the dashboard on `http://localhost:3000` and the server on port
8080. The server reads music from `~/Music` and videos from `~/Videos` or
`~/Movies`. To change that, copy the settings you need into
`server/livingroomcloud.config`:

```json
{
  "listen": ":8080",
  "music": "~/Music",
  "videos": "~/Videos",
  "data": "~/.livingroom",
  "omdbKey": ""
}
```

Run the server tests with `cd server && go test ./...`.

Setting up a Pi
---------------

Provisioning uses Ansible from your computer. Put the Pi's address in
`ansible/.ansible/hosts` and the SSH details in `ansible/.ansible/ssh.config`,
then:

```sh
pnpm provision    # install and configure everything the server needs
pnpm deploy       # build this checkout and install it on the Pi
```

After the first deploy the Pi updates itself from published releases, described
below. `pnpm deploy` remains the way to put an unreleased build on a device.

Releases and updates
--------------------

The git tag is the version. Nothing else is edited to make a release.

```sh
git tag v0.5.0
git push origin v0.5.0
```

Pushing the tag runs `.github/workflows/release.yml`. It tests the server,
builds the dashboard and the server with that version stamped into both, and
publishes a GitHub release with one bundle per architecture and a
`SHA256SUMS` file:

```
livingroom-0.5.0-linux-arm64.tar.gz    64-bit Raspberry Pi OS
livingroom-0.5.0-linux-arm.tar.gz      32-bit Raspberry Pi OS
SHA256SUMS
```

Each bundle holds the server as `livingroom` and the dashboard as
`dashboard/`. `sh scripts/build-release.sh` builds the same files locally
into `dist/`.

Version numbers follow semantic versioning: raise the patch number for a fix,
the minor number for a feature, and the major number for a change that needs
work on the device. A tag with a suffix, such as `v0.6.0-rc.1`, is published
as a pre-release and is never offered to a device.

A build that is not on a tag is named after the last tag and its distance
from it, for example `0.5.0+3.gabc1234`. `pnpm deploy` installs such a build.
It is not offered `0.5.0` as an update, and it is offered `0.5.1`. Before the
first tag exists, a build is `0.0.0` plus the commit, and any release is newer.

### How a device updates

The server asks GitHub for the latest release a minute after it starts and
every twelve hours after that. **Settings › About › Check for updates** asks
now. When the release is newer than what is running, every open dashboard
shows a popup that offers to install it.

Installing downloads the bundle for the device, checks it against
`SHA256SUMS`, runs the new server once to confirm it starts and reports the
right version, and then swaps the server and the dashboard into place. The
server exits and systemd starts the new one. The versions that were replaced
stay next to the new ones as `livingroom.previous` and `dashboard.previous`.
To go back by hand:

```sh
cd ~/.livingroom
mv server/livingroom.previous server/livingroom
rm -rf dashboard && mv dashboard.previous dashboard
sudo systemctl restart livingroom
```

Two optional settings in `livingroomcloud.config` change where releases come
from: `updateRepo` (`owner/name`, default `vekjja/livingroom.cloud`) and
`updateToken`, a GitHub token with read access, needed only when the
repository is private.

### System packages

**Settings › About › System packages › Update** runs `apt update` and
`apt upgrade` on the device and shows the progress. The server has no root
access, so provisioning installs a root-owned helper
(`/usr/local/sbin/livingroom-system-update`), a systemd unit that runs it,
and a PolicyKit rule that lets the server start that one unit. Run
`pnpm provision` once on a device that was set up before this existed.
