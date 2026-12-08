# Suggestions

The video library and Music suggest what is next, from what was watched and
played on the device.

- In the video library, **You might like** is films, shows, and seasons that are
  not on the device.
- In the music library, **You might like** is what is on the device and has not
  been played lately, and **Not here yet** is what is not.

Pressing something that is not on the device opens Torrent Search with it already
searched for, and from a result you pick the files and where they go. The cross
on a card takes that suggestion away for good. Only an admin and a downloader get
these, and only when the device can download. Use it for what you have the right
to download.

When the last episode on the device was watched and there is another season,
that season comes first.

The page of a film or a show has **More like this**, and the page of an artist
has **Similar artists** and the albums that are missing. The player has them as
well: under the controls on a phone, over the picture when a film has ended,
and at the end of the queue for music.

## Where they come from

| Service | What it is asked |
| --- | --- |
| [The Movie Database](https://www.themoviedb.org) | Which films and shows are like one, with a poster and a few words about each, and which seasons of a show have been shown. |
| [Deezer](https://developers.deezer.com) | Which artists are like one, and which albums they made. |

The Movie Database needs the same token as the posters and plots, `tmdbToken`
in the [configuration](configuration.md). Without one, no films and shows are
suggested. Deezer needs no account.

The device starts from the last twelve films and shows and the eight artists
that are played most. Those for videos take a few seconds. Deezer is asked with
pauses in between, so the first ones for music take a minute or two. Each
answer is kept for a month.

What is alike is put in order by how similar it is, whether the kind is the
same, how well known and how well liked it is, and how many of the things you
watched or played lead to it. Without the internet, the music library still has
what is on the device and of the kinds you play.

## What is sent

The services are told the names of films, shows and artists, and nothing about
who watches. The pictures of what is not on the
device are loaded by the browser from the service that has them. `"suggestions": false` in the
[configuration](configuration.md) turns all of it off.
