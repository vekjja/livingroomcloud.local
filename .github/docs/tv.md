# Playing on the TV

Plug the Pi into a TV with an HDMI cable. The TV shows the Living Room Cloud
logo, and the video and music players in the dashboard get a **Play on the
TV** button.

To play on a TV or a speaker that is not plugged into the Pi, such as a
Chromecast, see [Playing on another device](casting.md).

## The remote

While something plays on the TV, the player for it becomes the TV's remote, on
every device that has the dashboard open: the video player card for a video,
and the music's card for music. Its buttons steer the TV, and what belongs to
the player stays: the lyrics of the song, which follow the TV, its heart, and
what to watch next.

The button that sent it to the TV is in the same place, lit, and brings it
back: **Watch here instead** for a video and **Listen here instead** for
music, from where the TV was. After **Play on the TV** for a video, that
browser keeps sending the videos you pick to the TV, also once the TV has
stopped, until **Watch here instead** is pressed. Music that is picked while
the TV plays music goes to the TV as well.

When that player is put away or closed, the same controls are in the TV's
own [player card](dashboard.md#the-player-card) instead. A phone has them in
the **Player** tab, and in a row over the tabs while another app is open. The
two are never shown together. While something also plays in that browser, the
card is for that, and the TV's is back when it is stopped. On a phone the
same controls are also on the lock screen.

Stopping takes half a second. The sound is paused first, so that the TV gets
silence before the sound output closes. Cut off in the middle of a note, the
Pi's HDMI output can leave the TV with a steady tone.

## Setup

`pnpm provision` sets this up. It installs [mpv](https://mpv.io), which plays
straight on the HDMI output, and starts it in place of the desktop and its
login screen. The server tells mpv what to play. While the Pi starts, restarts
and shuts down, the screen shows the logo in place of the start-up text and
the Raspberry Pi OS welcome picture. To set up only that boot splash, run
`cd ansible && ansible-playbook playbooks/provision.yml --tags splash`. It
shows from the next restart on.

**Settings › Appearance** has a **TV wallpaper**: what the TV shows in place
of the logo while nothing plays. It is one picture of your own, or a folder of
pictures on the device, which can follow each other every so often, in order
or at random.

## What to know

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
- **A phone's volume buttons change the phone's volume, not the TV's.** Web
  pages cannot see the hardware volume buttons, so the TV's volume is set with
  the slider in its controls.

## Settings

Two settings under `livingroomcloud` in
[`group_vars/all.yml`](../../ansible/playbooks/group_vars/all.yml)
change this. `tv: false` skips setting up the TV when the Pi is provisioned,
which leaves the screen and the desktop alone; it does not take the player
off a Pi that already has it. `tv_options` lists extra
[mpv options](https://mpv.io/manual/stable/#options), such as
`sub-font-size=60` for larger subtitles. Run `pnpm provision` after changing
`tv_options`.

To try playing on the TV without a Pi, see [Development](development.md#playing-on-the-tv).
