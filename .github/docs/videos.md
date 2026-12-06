# Videos

A video goes into the library under a readable name as soon as it has
arrived, and posters and descriptions come from
[OMDb](https://www.omdbapi.com/) by that name when an API key is set (see
[Configuration](configuration.md)). The file itself is left as it arrived.

## What plays where

A browser plays MP4 with H.264 or HEVC video and AAC or MP3 sound. Anything
else plays on a [TV plugged into the Pi](tv.md), with the sound it came with.

Chrome and Edge also play many unconverted videos as they are, without
asking: those with an H.264, HEVC, VP9 or AV1 picture. Dolby sound the browser
cannot play is decoded in the page.

## Converting

A video a browser cannot play is converted when you ask: the player asks when
you play such a video in a browser, and a video's settings in the library have
**Convert for browsers**.

- The converted MP4 takes the original's place, or, with **Keep the original
  for the TV**, sits beside it. A video that is there in both forms is one
  video in the library: a browser plays the MP4 and the TV plays the original.
- Conversion uses the Pi's hardware encoder when the board has one and falls
  back to software when it does not.
- `LIVINGROOM_CONVERT=always` in the server's environment converts every such
  file as it arrives instead.

## Watching

The player remembers where you stopped. A film watched past 96% is marked as
watched and leaves **Continue watching**, where any card can also be removed by
hand. The shuffle button in the library plays something at random.

Downloads and saved videos can live on a USB drive; see
[USB drives](usb-drives.md).
