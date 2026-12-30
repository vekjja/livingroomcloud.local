<div align="center">

<img src="logo.svg" alt="A couch inside a cloud" width="160" />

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
[Install](#install-on-a-raspberry-pi) ·
[Remote access](#remote-access) ·
[Documentation](docs/README.md)

</div>

---

Plug in the Pi and open **`http://livingroomcloud.local`** from a phone, a
laptop, or a TV browser. Everything runs on the device: no account, no
subscription, and nothing leaves your network.

On a computer the dashboard works like a desktop: each app opens in a window
you can move, resize, minimize, and close, and what plays stays in reach in a
mini player on top of them. On a phone each app fills the screen, with tabs
along the bottom.

| You want to | Start here |
| --- | --- |
| **Use one that is already set up** | Open `http://livingroomcloud.local` on its network. To reach it from elsewhere, see [Remote access](#remote-access). |
| **Set one up on a Raspberry Pi** | [Install on a Raspberry Pi](#install-on-a-raspberry-pi). |
| **Work on the code** | [Development](docs/development.md), [Architecture](docs/architecture.md), and [RELEASING.md](RELEASING.md). |

## Features

| | |
| --- | --- |
| 🎬 **Video library and player** | Your own video files become a library with posters, grouped into films and shows by season and episode. The player remembers where you stopped, switches audio tracks, and shows subtitles. [More](docs/videos.md) |
| 🎵 **Music library and player** | Your MP3, FLAC, M4A, AAC, OGG, and WAV files as albums, artists, and playlists, with covers. It plays on from one album to the next while you use the rest of the dashboard. [More](docs/dashboard.md#music) |
| ✨ **Suggestions** | What to watch and play next, from what you watched and played. [More](docs/suggestions.md) |
| 📺 **Play on the TV** | Plug the Pi into a TV with an HDMI cable and send a film, an episode, or your music to it. Your phone is the remote. [More](docs/tv.md) |
| 📡 **Play on another device** | Send it to a Chromecast, a smart TV or a speaker on your network instead, from any phone, an iPhone included. The Pi finds them. [More](docs/casting.md) |
| 📁 **File browser** | Upload from the device in your hand, make folders, rename, and delete. |
| 💽 **USB drives** | Drives are ready as soon as they are plugged in, and can hold your videos and your music. Add the folders on a drive that already hold movies or music, and they join the libraries as they are. Move what is on the Pi to one when it gets full. [More](docs/usb-drives.md) |
| 🧲 **Torrent downloader** | Search for a torrent, pick which of its files you want, and save them to your library or any folder. Use it for files you have the right to download, such as Linux images and freely licensed media. |
| 📶 **Wi-Fi setup** | Join a network from the dashboard, or let the Pi share its own access point where there is no router. [More](docs/install.md#wi-fi-at-startup) |
| 📊 **System cards** | Processor, memory, network, and storage at a glance, a live log viewer, and the queue of video conversions. |
| ⬆️ **Updates from the dashboard** | The Pi finds new releases on its own and offers to install them, along with operating system updates. When a release needs more from the system around it, the Pi sees to that too. [More](docs/updates.md) |
| 🌍 **Remote access** | Open the same dashboard from anywhere through [livingroom.cloud](https://livingroom.cloud), and share it with people you choose. Off until you turn it on. [More](docs/remote-access.md) |
| 🔒 **Optional password** | An admin password for everything, and a viewer password for watching and listening. [More](docs/passwords.md) |

## How it works

One Go binary on the Pi serves the dashboard, the API, and the media streams.
It works with ffmpeg for video conversion, PostgreSQL for the library catalog,
qBittorrent for downloads, NetworkManager for Wi-Fi, and mpv for the TV, all of
which provisioning installs. See [Architecture](docs/architecture.md).

## Install on a Raspberry Pi

Works on a **Pi 5**, a **Pi 4**, or a **Pi Zero 2 W** running Raspberry Pi OS.
Provisioning runs from your computer with Ansible:

```sh
pnpm provision    # install and configure everything the server needs
pnpm deploy       # build this checkout and install it on the Pi
```

After that the Pi keeps itself up to date from published releases.
[Install on a Raspberry Pi](docs/install.md) has the details, including how
Wi-Fi is set up at startup.

## Remote access

Turn it on in **Settings › Security › Remote access**, link the device to your
account at [livingroom.cloud](https://livingroom.cloud) with a code, and the
same dashboard opens from anywhere. Nothing is opened on your router.
[Remote access](docs/remote-access.md) covers setup, sharing, and what to know.

## Documentation

Everything else is in [`docs/`](docs/README.md):

- [The dashboard](docs/dashboard.md)
- [Install on a Raspberry Pi](docs/install.md)
- [Passwords](docs/passwords.md)
- [Videos](docs/videos.md)
- [Playing on the TV](docs/tv.md)
- [Playing on another device](docs/casting.md)
- [USB drives](docs/usb-drives.md)
- [Remote access](docs/remote-access.md)
- [Updates](docs/updates.md)
- [Architecture](docs/architecture.md)
- [Development](docs/development.md)
- [Configuration](docs/configuration.md)
- [Releasing](RELEASING.md)
