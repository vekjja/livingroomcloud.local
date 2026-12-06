<div align="center">

# Living Room Cloud

**The cloud behind the couch.**

A personal media server for a Raspberry Pi. Your videos, your music, your files,
on your own network.

[![Build](https://github.com/vekjja/livingroomcloud.local/actions/workflows/build.yml/badge.svg?branch=main)](https://github.com/vekjja/livingroomcloud.local/actions/workflows/build.yml)
[![Release](https://img.shields.io/github/v/release/vekjja/livingroomcloud.local?sort=semver&label=release)](https://github.com/vekjja/livingroomcloud.local/releases/latest)
[![Go](https://img.shields.io/github/go-mod/go-version/vekjja/livingroomcloud.local?filename=server%2Fgo.mod&logo=go&logoColor=white)](../server/go.mod)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=white)](../package.json)
[![Raspberry Pi](https://img.shields.io/badge/Raspberry%20Pi-5%20%C2%B7%204%20%C2%B7%20Zero%202%20W-C51A4A?logo=raspberrypi&logoColor=white)](#install-on-a-raspberry-pi)

[Features](#features) ·
[How it works](#how-it-works) ·
[Run it locally](#run-it-locally) ·
[Install on a Pi](#install-on-a-raspberry-pi) ·
[Remote access](#remote-access) ·
[Configuration](#configuration) ·
[Releases](#releases-and-updates)

</div>

---

Plug in the Pi and open **`http://livingroomcloud.local`** from a phone, a
laptop, or a TV browser. Everything runs on the device: no account, no
subscription, and nothing leaves your network.

The dashboard is a board of cards. Open the ones you use, drag and resize them,
and the layout is remembered.

| You want to | Start here |
| --- | --- |
| **Use one that is already set up** | Open `http://livingroomcloud.local` on its network. To reach it from elsewhere, see [Remote access](#remote-access). |
| **Set one up on a Raspberry Pi** | [Install on a Raspberry Pi](#install-on-a-raspberry-pi), then [Wi-Fi at startup](#wi-fi-at-startup). |
| **Work on the code** | [Run it locally](#run-it-locally), [Working on it](#working-on-it) for remote access, and [RELEASING.md](RELEASING.md) for how a change reaches devices. |

## Features

| | |
| --- | --- |
| 🎬 **Video library and player** | Copy or upload your own video files and they become a library with posters, grouped into films and into shows by season and episode. A file a browser cannot play is converted when you ask for it, and plays on a TV as it is. A shuffle button plays something at random, and a film watched past 96% is marked as watched and leaves "Continue watching", where any card can also be removed by hand. The player remembers where you stopped, switches audio tracks, and shows subtitles. |
| 🎵 **Music player** | Plays the MP3, FLAC, M4A, AAC, OGG, and WAV files in your music folder, with shuffle and repeat. Music keeps playing while you use the rest of the dashboard. |
| 📺 **Play on the TV** | Plug the Pi into a TV with an HDMI cable and send a film, an episode, or your music to it. The TV shows only the picture, and the dashboard on your phone is the remote: pause, seek, volume, audio tracks, and subtitles. |
| 📁 **File browser** | Upload from the device in your hand, make folders, rename, and delete. USB drives are mounted as they are plugged in and show up next to the built-in storage. |
| 💽 **USB drives** | Pick a USB drive in Settings › Storage for downloads, for saved videos, or both. Its videos join the library whenever it is plugged in. |
| 🧲 **Torrent downloader** | Search for a torrent, pick which of its files you want, and save them to your videos, your music, or any folder. The queue shows progress and speed, with pause, resume, and priority. Use it for files you have the right to download, such as Linux images and freely licensed media. |
| 📶 **Wi-Fi setup** | Join a network from the dashboard, or turn the Pi into its own access point so devices connect to it directly where there is no router. When no saved network can be joined, the Pi shares that access point by itself so you can reach it and choose one. A network it has joined before is rejoined in one tap, without typing the password again. |
| 📊 **System cards** | Processor, memory, network, and storage at a glance, a live log viewer, and the queue of video conversions. |
| ⬆️ **Updates from the dashboard** | The Pi finds new releases on its own and offers to install them. Operating system packages update from the same screen, with a progress bar. |
| 🌍 **Remote access** | Turn it on in Settings, link the device to your account at [livingroom.cloud](https://livingroom.cloud) with a code, and the same dashboard opens from anywhere. Nothing to set up on your router. Off until you turn it on. |
| 🔒 **Optional password** | Require a password in Settings to keep the dashboard private on a shared network: an admin password for everything, and a viewer password for watching and listening. |

## How it works

One Go binary serves the dashboard, the API, and the media streams. It leans on
five programs that provisioning installs next to it.

```mermaid
flowchart LR
    browser["Browser<br/>phone · laptop · TV"]
    releases["GitHub Releases"]
    relay["livingroom.cloud<br/>relay"]
    tv["TV"]

    subgraph pi["Raspberry Pi"]
        server["livingroom<br/>Go server"]
        dashboard["Dashboard<br/>React"]
        files[("Music · Videos<br/>USB drives")]
        ffmpeg["ffmpeg<br/>video conversion"]
        postgres[("PostgreSQL<br/>library catalog")]
        qbit["qBittorrent<br/>downloads"]
        nm["NetworkManager<br/>Wi-Fi · access point"]
        mpv["mpv<br/>plays on the TV"]
    end

    browser <-->|"HTTP"| server
    server --- dashboard
    server --- files
    server --- ffmpeg
    server --- postgres
    server --- qbit
    server --- nm
    server --- mpv
    mpv -->|"HDMI"| tv
    server -. "checks twice a day" .-> releases
    server -. "remote access, when on" .-> relay
```

| Path | What it holds |
| --- | --- |
| [`server/`](../server) | The server. Go, standard library HTTP, one binary. |
| [`src/`](../src) | The dashboard. React 19 and Material UI. |
| [`ansible/`](../ansible) | Provisioning for a fresh Raspberry Pi OS install: packages, Wi-Fi, PostgreSQL, qBittorrent, firewall, the TV player, and the systemd units. |
| [`scripts/`](../scripts) | Build helpers, including the release bundle. |
| [`.github/workflows/`](workflows) | The build and release pipelines. |

A video goes into the library under a readable name as soon as it has
arrived, and posters and descriptions come from
[OMDb](https://www.omdbapi.com/) by that name when an API key is set. The file
itself is left as it arrived. A browser plays MP4 with H.264 or HEVC video and
AAC or MP3 sound. Anything else plays on a TV plugged into the Pi, with the
sound it came with, and is converted for browsers when you ask: the player
asks when you play such a video in a browser, and a video's settings in the
library have **Convert for browsers**. The converted MP4 takes the original's
place, or, with **Keep the original for the TV**, sits beside it. A video
that is there in both forms is one video in the library: a browser plays the
MP4 and the TV plays the original. Chrome and Edge play many unconverted
videos as they are, without asking: those with an H.264, HEVC, VP9 or AV1
picture. Dolby sound the browser cannot play is decoded in the page.
Conversion uses the Pi's hardware encoder when the board has one and falls
back to software when it does not. `LIVINGROOM_CONVERT=always` in the server's
environment converts every such file as it arrives instead.

NetworkManager joins the saved Wi-Fi networks. The server watches the link and
shares an access point when none can be joined. See
[Wi-Fi at startup](#wi-fi-at-startup).

The dashboard talks to the server over plain HTTP and nothing else. Songs and
films are ordinary files read with Range requests, so the browser does the
buffering and the seeking, keeps a song playing when a phone locks, and
resumes a download that was cut off. An upload is one request that the server
writes straight to disk. A file is named by its real path on the Pi, such as
`/home/livingroomcloud/Videos/Film.mp4`; `/Music` and `/Videos` also work as
short names for the two libraries. Only the disks the file browser shows and
the libraries can be reached, and names that start with a dot cannot.

## Run it locally

You need **Go**, **Node.js**, and **pnpm**. ffmpeg and PostgreSQL are optional:
without them the server still runs, but videos are not converted and the
library has no saved details.

```sh
pnpm install
pnpm dev
```

The dashboard opens on <http://localhost:3000> and talks to the server on port
8080. Music is read from `~/Music` and videos from `~/Videos` or `~/Movies`.

```sh
cd server && go test ./...    # server tests
pnpm build                    # production dashboard into build/
```

To try [playing on the TV](#on-the-tv) without a Pi, run mpv in a window and
point the server at it:

```sh
mpv --idle --force-window --input-ipc-server=/tmp/livingroom-tv.sock
LIVINGROOM_TV_SOCKET=/tmp/livingroom-tv.sock pnpm dev
```

## Install on a Raspberry Pi

Works on a **Pi 5**, a **Pi 4**, or a **Pi Zero 2 W** running Raspberry Pi OS.

Provisioning runs from your computer with Ansible. Put the Pi's address in
`ansible/.ansible/hosts` and the SSH details in `ansible/.ansible/ssh.config`,
then:

```sh
pnpm provision    # install and configure everything the server needs
pnpm deploy       # build this checkout and install it on the Pi
```

After the first deploy the Pi keeps itself up to date from published releases.
`pnpm deploy` remains the way to put an unreleased build on a device.

### Wi-Fi at startup

NetworkManager joins the saved Wi-Fi networks by itself. The server watches and
only steps in when that does not work:

- With no saved network, or none in range, the Pi shares the **Living Room
  Cloud** access point within about half a minute of starting. Join it and open
  `http://10.0.0.10` to choose a network.
- A saved network that is in range but does not connect gets about 45 seconds
  before the access point starts.
- An access point the Pi started this way goes back to a saved network by
  itself once one is in range and no device is connected to the access point.
  An access point you start from Settings stays until you join a network or
  restart the Pi.
- With a network cable plugged in, the Pi does not start the access point by
  itself.

**Settings › Network › Join another network** lists the networks the Pi has
joined before, even before a search. Choosing one joins it with the password
the Pi already has. If that password has changed, choose **Use another
password**; the Pi also asks for it when the saved one does not work.

The server only manages Wi-Fi on a machine that has the `livingroom-ap`
NetworkManager profile, which provisioning installs. Set
`LIVINGROOM_WIFI=manual` in the server's environment to manage Wi-Fi yourself.

### Password

**Settings › Security › Require password** asks for a password before anyone
can use the dashboard. There are two:

- The **admin password** lets a person do everything.
- The **viewer password**, which is optional, lets a person watch and listen.
  Settings, files, the library, downloads, conversions, updates, and
  switching the Pi off are hidden from them, and the Pi turns those requests
  away.

Every request then needs the token a sign-in returns, which lasts a day and
stops working when its password changes.

- The passwords stay on the Pi. The dashboard is only told whether each is
  set, and saving other settings leaves them alone.
- Five wrong passwords from one device lock that device out for 30 seconds.
  Each further miss doubles the wait, up to 15 minutes.
- The server speaks HTTP, not HTTPS. A password keeps other people on your network
  out of the dashboard. It does not hide the password from someone who can
  read the network's traffic.

### USB drives

A USB drive is mounted at `/media/<its label>` as soon as it is plugged in,
and unmounted when it is pulled out. FAT, exFAT, NTFS, ext4, btrfs, and XFS
drives work. On FAT, exFAT, and NTFS the server's account owns everything; a
new, empty Linux-formatted drive is handed to that account.

**Settings › Storage** lists the drives and picks one for downloads and one
for saved videos. On a drive everything goes in a `Living Room Cloud` folder,
with `Downloads` and `Videos` in it, and the rest of the drive is left alone.
The video library lists those folders on every drive that has them while the
drive is plugged in. With the chosen drive unplugged, new downloads and videos
go to the SD card until it is back. Videos already saved are not moved.

**Power.** A Pi 5 on anything less than the official 27 W (5 V, 5 A) supply
limits all its USB ports together to 600 mA. That is enough for a flash
drive or most SSDs, and too little for most bus-powered hard drives: the Pi
switches the ports off, and the drive never appears. Use the 27 W supply, a
powered USB hub, or a drive with its own power adapter. Settings › Storage
says when this has happened.

**Wi-Fi.** A drive running at USB 3 speed, in one of the blue ports, gives
off radio noise in the 2.4 GHz band right beside the Pi's Wi-Fi antenna. The
Pi can still hear its network but can no longer send, so it drops off it,
and the access point it falls back to is on 2.4 GHz too. Use a black USB 2.0
port, which is fast enough to stream from, or join a 5 GHz network, or use
Ethernet.

The provisioning tasks are tagged `usb`:

```sh
cd ansible && ansible-playbook playbooks/provision.yml --tags usb
```

### On the TV

Plug the Pi into a TV with an HDMI cable. The TV shows the Living Room Cloud
logo, and the video and music players in the dashboard get a **Play on the
TV** button.

While a video plays on the TV, the video player card stops playing it in the
browser and becomes the TV's remote, on every device that has the dashboard
open. After **Play on the TV**, that browser keeps sending the videos you
pick to the TV, also once the TV has stopped, until **Play here** brings
them back to the browser. Music on the TV, and a video while the player card
is closed or minimized, are steered from a remote at the bottom of the
dashboard. On a phone that remote is always there while the TV plays, above
whatever window is open, and the same controls are on the lock screen.

`pnpm provision` sets this up. It installs [mpv](https://mpv.io), which plays
straight on the HDMI output, and starts it in place of the desktop and its
login screen. The server tells mpv what to play. While the Pi starts, the
screen shows the logo in place of the Raspberry Pi OS welcome picture.

**Settings › Appearance** has a **TV wallpaper**: what the TV shows in place
of the logo while nothing plays. It is one picture of your own, or a folder of
pictures on the device, which can follow each other every so often, in order
or at random.

- **Files play as they are.** A video that has not been converted for a
  browser plays on the TV as it arrived. A film carries on from where you
  stopped it in the browser, and where you stop on the TV is remembered the
  same way.
- **With no screen plugged in, Play on the TV is switched off.** Unplugging
  the screen stops what is playing and keeps its place.
- **A keyboard or mouse plugged into the Pi does nothing.** Use SSH to work on
  the device. `sudo systemctl stop livingroom-tv` gives the keyboard back, and
  `sudo systemctl start getty@tty1` brings back the login prompt.
- **Sound goes to the TV** over the same HDMI cable.
- **The screen is driven at the resolution it asks for.** The TV's controls
  in the dashboard have a resolution menu to pick a lower one, which is
  easier on a small Pi with a 4K screen. Changing it takes a few seconds, and
  what was playing carries on.
- **The Pi's decoder chips are used where the board has them:** HEVC on a
  Pi 5 and a Pi 4, H.264 on a Pi 4 and a Zero 2 W. Everything else is decoded
  by the processor, which on a Zero 2 W may be too slow for 1080p.

Two settings under `livingroomcloud` in
[`host_vars/livingroomcloud.yml`](../ansible/playbooks/host_vars/livingroomcloud.yml)
change this. `tv: false` leaves the screen and the desktop alone.
`tv_options` lists extra [mpv options](https://mpv.io/manual/stable/#options),
such as `sub-font-size=60` for larger subtitles. Run `pnpm provision` after
changing either.

## Remote access

Open the dashboard from anywhere by signing in at
[livingroom.cloud](https://livingroom.cloud). It is off until you turn it on.

### Set it up

**At home, on the dashboard:**

1. Open **Settings**, then **Security**, and find **Remote access**.
2. Turn on **Reach this device from outside your network**. The Pi connects
   out to `cloud.livingroom.cloud` and stays connected. Nothing is opened on
   your router.
3. Choose **Get a code**. The Pi shows a code like `ABCD-EFGH` and a QR code.
   It is good for ten minutes and works once.

**In any browser, on any network:**

4. Go to <https://livingroom.cloud> and sign in with Google, or scan the QR
   code with a phone.
5. Enter the code under **Add a device**.
6. Choose **Open**. It is the same dashboard, served by the Pi.

After that, signing in at livingroom.cloud and choosing **Open** is all it
takes.

### What to know

- **Only the linked account gets in, and the people you put on the couch.**
  Until a code is entered the Pi is connected but nobody can reach it. Once
  it is linked, **On the couch** under Remote access lets you add other
  people by the address of their Google account. They sign in at
  livingroom.cloud with that account and find your device under **Shared
  with you**. Each one is a **Viewer**, who can watch and listen, or an
  **Admin**, who can do what you can from outside; switch it beside their
  address. **Remove** ends their access at once.
- **Admins change it from anywhere.** The switch, **Unlink**, and the couch
  work at home and through livingroom.cloud, for an admin: you, or a guest
  you made an admin. From outside, turning remote access off or unlinking
  ends that visit, so the dashboard asks first; turning it back on takes
  being at home. The code that links the device is only given out at home,
  so claiming a device still takes being on its network.
- **The password still applies.** With one required under Security, the
  dashboard asks for it remotely too, and a guest gets the lesser of what
  the password and the couch allow.
- **Videos that are not converted play there too,** in Chrome and Edge, when
  their picture is H.264, HEVC, VP9 or AV1. Dolby sound that the browser
  cannot play is decoded in the page. Anything else is offered for
  converting.
- **Films use your upload speed.** Everything watched remotely leaves your home
  connection first.
- **An update may be asked for.** If the dashboard says the device needs an
  update before it can be reached from outside, install it under Settings,
  About, at home. Updates do not come through the relay.

The Pi keeps a key in `remote.json` in its data folder. That key is the
device: delete the file and it becomes a new one that has to be linked again.

### Working on it

The website and the relay live in
[vekjja/livingroom.cloud](https://github.com/vekjja/livingroom.cloud). The
device's side is [`server/internal/remote`](../server/internal/remote): the
key, the connection to the relay, and the code and unlink requests. Its tests
run against a stand-in relay, so they need no network:

```sh
cd server && go test ./internal/remote/
```

To try the whole flow on one machine, run a relay and the site from a
livingroom.cloud checkout, and point this server at that relay:

```sh
LIVINGROOM_RELAY=http://relay.localhost:8090 pnpm dev
```

The other two commands, and the design, are in that repository's
[README](https://github.com/vekjja/livingroom.cloud#all-three-on-one-machine)
and [docs/remote-access.md](https://github.com/vekjja/livingroom.cloud/blob/main/docs/remote-access.md).

## Configuration

The server reads `livingroomcloud.config` from the folder it starts in, then
`~/.livingroomcloud.config`. Pass `-config <file>` or set `LIVINGROOM_CONFIG` to
use another file. Every setting is optional.

```json
{
  "listen": ":8080",
  "music": "~/Music",
  "videos": "~/Videos",
  "omdbKey": ""
}
```

<details>
<summary><b>All settings</b></summary>

<br/>

| Setting | Default | What it is |
| --- | --- | --- |
| `listen` | `:80` on the Pi, `:8080` elsewhere | Address the server listens on. |
| `music` | `~/Music` | Music library folder. |
| `videos` | `~/Videos` | Video library folder. |
| `data` | `~/.livingroom` | Settings, converted videos, and download state. |
| `dashboard` | `~/Dashboard`, or `build/` in a checkout | Folder holding the built dashboard. |
| `log` | `livingroom.log` in the data folder | Log file. |
| `database` | the local `livingroomcloud` database | PostgreSQL connection string for the library catalog. |
| `omdbKey` | none | OMDb API key for posters and descriptions. |
| `qbitUrl`, `qbitUser`, `qbitPassword` | none | Where qBittorrent's WebUI is and how to sign in. |
| `updateRepo` | `vekjja/livingroomcloud.local` | GitHub repository releases come from, as `owner/name`. |
| `updateToken` | none | GitHub token with read access. Needed only for a private repository. |
| `tvSocket` | `/run/livingroom-tv/mpv.sock` | Where the mpv that plays on the TV listens for the server. `LIVINGROOM_TV_SOCKET` in the environment sets it too. |
| `relayUrl` | `https://cloud.livingroom.cloud` | The relay used for remote access. `LIVINGROOM_RELAY` in the environment sets it too. |

</details>

## Releases and updates

**A release is a pull request.** Work lands on `dev`. A pull request from `dev`
into `main` titled `Release v0.2.0` is the release: the title is the version
and the description is the release notes.

```sh
gh pr create --base main --head dev --title "Release v0.2.0"
gh pr merge --merge
```

```mermaid
flowchart LR
    work["feature branches<br/>and small commits"]
    dev["dev<br/>the next release"]
    main["main<br/>the latest release"]
    release["GitHub release<br/>tag · bundles · notes"]
    pi["Every installed Pi"]

    work -->|"pull request or push"| dev
    dev -->|"pull request titled<br/>Release v0.2.0"| main
    main -->|"on merge"| release
    release -. "offered as an update" .-> pi
    main -. "dev catches up" .-> dev
```

Merging runs [`release.yml`](workflows/release.yml). It tests the server,
builds the dashboard and the server with the version stamped into both, tags
the merge commit, and publishes a GitHub release:

```
livingroom-0.2.0-linux-arm64.tar.gz    64-bit Raspberry Pi OS
livingroom-0.2.0-linux-arm.tar.gz      32-bit Raspberry Pi OS
SHA256SUMS
```

**The git tag is the version.** Nothing in the repository is edited to make a
release, and nobody creates the tag by hand.

[**RELEASING.md**](RELEASING.md) has the whole process: the branches, writing
the release notes, choosing a version, pre-releases, hotfixes, and what to do
when a release goes wrong.

### Versions and livingroom.cloud

The server and the dashboard are one version: they ship in one bundle, and the
dashboard opened remotely is served by the device itself.

The website and relay at livingroom.cloud have **their own version numbers**,
and the two are not kept in step. What a device and the relay say to each other
is a protocol with a version of its own, `1` today.

| Device | livingroom.cloud | Protocol |
| --- | --- | --- |
| 0.3.0 and later | 0.5.0 and later | 1 |

The relay keeps serving older devices, because a device is only updated when
its owner taps Update. If a device ever becomes too old, the relay says so and
the dashboard asks for an update. The rules are in
[docs/versions.md](https://github.com/vekjja/livingroom.cloud/blob/main/docs/versions.md).

### How a device updates

```mermaid
sequenceDiagram
    participant D as Dashboard
    participant S as Server on the Pi
    participant G as GitHub Releases

    S->>G: Is there a newer release?
    G-->>S: v0.2.0
    S-->>D: Show the update popup
    D->>S: Update now
    S->>G: Download the bundle and SHA256SUMS
    S->>S: Verify checksum, test-run the new server, swap files
    S-->>D: Restarting
    Note over S: systemd starts the new version
    D->>D: Reload into 0.2.0
```

- **Checks** happen a minute after the server starts and every twelve hours
  after that. **Settings › About › Check for updates** asks right away.
- **Release news** comes through livingroom.cloud when remote access is on.
  The release workflow tells the site, the relay tells each connected device,
  and each device checks GitHub within the next two minutes, at a random
  moment so they do not all ask at once. The message is only a nudge: the
  release is still read from GitHub and verified as on any other check.
- **The popup** appears on every open dashboard when a newer release exists.
  "Later" hides it for that version in that browser; the update stays available
  in Settings.
- **Nothing is replaced until it is proven.** The download must match its
  checksum, and the new server must start and report the right version, before
  the old files are moved aside.

<details>
<summary><b>Going back to the previous version</b></summary>

<br/>

The files an update replaced stay next to the new ones as `livingroom.previous`
and `dashboard.previous`:

```sh
cd ~/.livingroom
mv server/livingroom.previous server/livingroom
rm -rf dashboard && mv dashboard.previous dashboard
sudo systemctl restart livingroom
```

</details>

### System packages

**Settings › About › System packages › Update** runs `apt update` and
`apt upgrade` on the device and shows the progress.

The server has no root access, so provisioning installs a root-owned helper
(`/usr/local/sbin/livingroom-system-update`), a systemd unit that runs it, and a
PolicyKit rule that lets the server start that one unit and nothing else.
