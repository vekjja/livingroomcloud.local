# Playing on another device

Both players have a **Play on another device** button. It lists what is on
your home network that a film or a song can be sent to, and plays it there:

- **A Chromecast**, and what has one built in: a Google TV, many smart TVs,
  a Nest speaker or display.
- **A TV, a speaker or a console that speaks DLNA**, as most smart TVs do.
- **AirPlay**, on an iPhone, an iPad and in Safari, from the list the phone
  has itself.

The Pi finds the devices and sends them what to play. A phone's browser can
only reach what its maker lets it, which on an iPhone is AirPlay alone, so the
list is the same on every phone and computer. The TV plugged into the Pi has a
button of its own beside it; see [Playing on the TV](tv.md).

## The remote

While a device plays, the player is its remote, on every phone and computer
that has the dashboard open, exactly as it is for [the TV](tv.md#the-remote):
play and pause, skip, the timeline, the volume, and stop. The player says
where it plays, such as **On Living Room TV**.

- **It carries on from where you were**, and where you stop there is
  remembered, so the film continues anywhere.
- **The next episode starts by itself**, and music goes on through its list,
  with shuffle and repeat.
- **Watch here instead** and **Listen here instead** are in the same list,
  and bring it back from where the device got to. Picking another device
  there moves it.
- **One thing plays at a time.** Sending something to a device stops the TV
  plugged into the Pi, and the other way round.
- **Stopping at the device is fine.** When somebody stops it with the TV's
  own remote, or sends the TV something else, the player is back in the
  browser with the place kept.

## What to know

- **The device has to be on the same network as the Pi**, and switched on.
  The list is looked up while it is open, and a device shows a few seconds
  after it wakes.
- **A speaker only plays music.** It is in the list for a video too, switched
  off.
- **A Chromecast gets what a browser gets.** An MP4 plays as it is. Most
  other videos are [repackaged as they play](videos.md#what-plays-where),
  with the picture untouched and the sound as stereo AAC. A video whose
  picture no browser plays has to be converted first. An older Chromecast
  has no HEVC decoder, and says that it could not play such a video.
- **A DLNA device gets the file as it arrived**, as the TV plugged into the
  Pi does. Whether it plays a given format is up to the device.
- **The sound track and the subtitles are the device's to pick.** The
  dashboard's menus for them are for the browser and the TV on the Pi.
- **AirPlay is the phone's own.** The phone sends the video itself and has
  the controls, and a video that is repackaged as it plays is not offered
  for it.
- **Sign-in still applies.** Anyone who may watch may send to a device, as to
  the TV. The device fetches the file from the Pi under an address made for
  that one sitting, which stops working when it ends, and is only answered
  on the home network.

## If a device does not show up

- Chromecasts are found over mDNS, and DLNA devices over SSDP. Both only work
  within one network: a guest Wi-Fi, or a router that keeps wireless devices
  apart ("AP isolation", "client isolation"), hides them from the Pi.
- A Pi set up before casting existed lets the answers of DLNA devices in
  after its next [system upgrade](updates.md#system-upgrades), which opens
  UDP port 1901 in its firewall. Chromecasts need nothing new.
- While the Pi shares [its own access point](install.md#wi-fi-at-startup),
  only what has joined that one is found.

## Working on it

| Part | Where |
| --- | --- |
| Finding devices, the two protocols, and the list that plays | [`server/internal/cast`](../../server/internal/cast) |
| The list (`/api/cast/devices`) and what a device fetches (`/cast/`) | [`server/internal/httpapi/cast.go`](../../server/internal/httpapi/cast.go) |
| The list in the players | [`src/components/cast`](../../src/components/cast) and [`src/utils/cast.js`](../../src/utils/cast.js) |

A device that plays is steered through the TV's own requests: `/api/tv/play`
with a `device`, and `/api/tv` and `/api/tv/control` for whatever plays. The
status then has `device`, and `screen` says whether a TV is plugged in.

The tests run against a stand-in Chromecast and a stand-in DLNA device, so
they need no network. To list what is on yours:

```sh
cd server && LIVINGROOM_CAST_LOOK=1 go test ./internal/cast/ -run TestLookAround -v
```

On macOS that needs **Local Network** allowed for the terminal, under
System Settings › Privacy & Security.
