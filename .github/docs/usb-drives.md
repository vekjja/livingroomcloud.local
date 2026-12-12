# USB drives

A USB drive is mounted at `/media/<its label>` as soon as it is plugged in,
and unmounted when it is pulled out. FAT, exFAT, NTFS, ext4, btrfs, and XFS
drives work. On FAT, exFAT, and NTFS the server's account owns everything; a
new, empty Linux-formatted drive is handed to that account. The EFI partition
a Mac or a PC puts on a drive is not mounted.

## Videos and music on a drive

**Settings › Storage** lists the drives and picks one for videos and one for
music. Until a place for music is picked, it goes where videos go. Everything
stays in the folder it was downloaded to, and the libraries list it from there.
On a drive it all goes in a `Living Room Cloud` folder, with `Downloads` for
videos and `Music` in it, and the rest of the drive is left alone. A `Videos`
folder beside them holds what was [moved there](#moving-to-a-drive).

- The libraries list those folders on every drive that has them while the
  drive is plugged in. To bring music along on a drive, put it in
  `Living Room Cloud/Music`.
- With the chosen drive unplugged, new downloads go to the SD card until it
  is back.
- What is already saved stays where it is, until you move it.
- Choosing the files of a download says which drive they go to, and how much
  room is left there.

## Your own folders

A drive that already holds movies, shows or music, sorted your own way, can
join the libraries as it is. **Settings › Storage** has **Your own folders**:
**Add a folder** picks a folder on a drive, or a whole drive, and asks whether
it holds videos, music, or both. Its videos and songs are listed right where
they are, and the list says how many there are.

- Nothing is moved, and no folder is made or deleted there. Posters are kept
  on the device. Renaming a video in the library renames its file, deleting
  one deletes it with its poster and subtitles, and converting one puts the
  MP4 beside it.
- Videos in your folders stay there, so they are not offered for moving to a
  drive.
- With the drive unplugged its videos and songs leave the libraries, and are
  back when it is plugged in again. What was watched, liked and put on
  playlists stays.
- The folders are looked through when one is added or comes back, soon after
  something changes in **Files**, and otherwise once an hour. A big music
  folder is looked through less often than a small one.
- Extras such as `Featurettes`, `Behind The Scenes` and `Movie-trailer.mkv`,
  samples, and a system's folders such as `$RECYCLE.BIN` are left out.
- Taking a folder out of the list takes its videos and songs out of the
  libraries. The files stay where they are.

A folder cannot be one the device already lists, such as its own **Videos**,
or a drive's `Living Room Cloud` folder. A whole drive can be picked, and its
`Living Room Cloud` folder is then listed as it always is.

## Moving to a drive

An admin can move what is on the SD card to a drive that is plugged in:

- one film or episode, from the button with three dots,
- a season or a show, from its menu,
- a song, an album, or an artist, from its menu in Music,
- or everything, with the button beside the search in **Videos** or
  **Music**. In **Videos** that is all of the shows or the movies when one of
  those is picked.

It asks which drive, and says when there is not enough room. Moving goes on in
the background, also with the dashboard closed, and the library shows how far it
is. What moves can be played meanwhile, and stays as it was in the library: where
you left off, what was watched, posters, likes, playlists, and names. Subtitles
and covers go along.

Each thing is copied in full before it is deleted from the device. Stopping
half-way, pulling the drive out, or a power cut leaves it on the device. What is
downloading, being converted, or playing on the TV has to finish first.

Videos go to `Living Room Cloud/Videos` on the drive, in the folders they were
in, and songs to `Living Room Cloud/Music`. With the drive unplugged they are
not in the library, and are back when it is.

## Power

A Pi 5 on anything less than the official 27 W (5 V, 5 A) supply limits all
its USB ports together to 600 mA. That is enough for a flash drive or most
SSDs, and too little for most bus-powered hard drives: the Pi switches the
ports off, and the drive never appears. Use the 27 W supply, a powered USB hub,
or a drive with its own power adapter. Settings › Storage says when this has
happened.

## Wi-Fi

A drive running at USB 3 speed, in one of the blue ports, gives off radio
noise in the 2.4 GHz band right beside the Pi's Wi-Fi antenna. The Pi can
still hear its network but can no longer send, so it drops off it, and the
access point it falls back to is on 2.4 GHz too. This happens with SSDs as
well as hard drives: the noise comes from the USB 3 connection, not the drive.
Use a black USB 2.0 port, which is fast enough to stream from, or join a 5 GHz
network, or use Ethernet.

## How it is set up

Provisioning installs a udev rule, a systemd unit, `livingroom-usb@.service`,
and its helper, `/usr/local/sbin/livingroom-usb`. The rule starts the unit for
each partition with a filesystem on a drive behind a USB port, and systemd
stops it, unmounting the drive, when the drive is pulled out or the machine
shuts down. These tasks are tagged `usb`:

```sh
cd ansible && ansible-playbook playbooks/provision.yml --tags usb
```
