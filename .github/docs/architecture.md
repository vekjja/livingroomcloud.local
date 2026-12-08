# Architecture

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

## Where the code lives

| Path | What it holds |
| --- | --- |
| [`server/`](../../server) | The server. Go, standard library HTTP, one binary. |
| [`src/`](../../src) | The dashboard. React 19 and Material UI. |
| [`ansible/`](../../ansible) | Provisioning for a fresh Raspberry Pi OS install: packages, Wi-Fi, PostgreSQL, qBittorrent, firewall, the TV player, USB drives, and the systemd units. Most of it is also the [system upgrade](updates.md#system-upgrades) a device runs on itself. |
| [`scripts/`](../../scripts) | Build helpers, including the release bundle. |
| [`.github/workflows/`](../workflows) | The build and release pipelines. |

## How the dashboard talks to the server

The dashboard talks to the server over plain HTTP, and over one WebSocket
for the [terminal](dashboard.md#terminal). Songs and
films are ordinary files read with Range requests, so the browser does the
buffering and the seeking, keeps a song playing when a phone locks, and
resumes a download that was cut off. An upload is one request that the server
writes straight to disk.

A file is named by its real path on the Pi, such as
`/home/livingroomcloud/Videos/Film.mp4`; `/Music` and `/Videos` also work as
short names for the two libraries. Only the disks the file browser shows and
the libraries can be reached. Names that start with a dot cannot, unless an
admin asks for hidden files, and the server's own settings and the folders
keys are kept in, such as `.ssh`, cannot be reached at all.

## Wi-Fi

NetworkManager joins the saved Wi-Fi networks. The server watches the link and
shares an access point when none can be joined. See
[Wi-Fi at startup](install.md#wi-fi-at-startup).

## Privileges

The server runs without root. What needs root is done by small units that
provisioning installs. The server's account may start these and nothing else:
restarting and shutting down the machine, [system package
updates](updates.md#system-packages), and [system
upgrades](updates.md#how-it-gets-to-be-root). systemd mounts [USB
drives](usb-drives.md) without being asked.
