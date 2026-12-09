# Suggestions

The video library and Music suggest what is like what you are looking at.

The page of a film or a show has **More like this**. The page of an artist or an
album has **Similar artists** and more albums by the same artist. The player has
them as well: under the controls on a phone, over the picture when a film has
ended, and at the end of the queue for music.

What is on the device comes first, and opens and plays like anything else. What
is not on the device is there only for an admin and a downloader, and only when
the device can download. Pressing one opens Torrent Search with it already
searched for, and from a result you pick the files and where they go. Use it for
what you have the right to download.

## Where they come from

| Service | What it is asked |
| --- | --- |
| [The Movie Database](https://www.themoviedb.org) | Which films and shows are like one, with a poster and a few words about each. |
| [Deezer](https://developers.deezer.com) | Which artists are like one, and which albums they made. |

The Movie Database needs the same token as the posters and plots, `tmdbToken`
in the [configuration](configuration.md). Without one, no films and shows are
suggested. Deezer needs no account.

The device asks when a page is first opened, which can take a few seconds.
Each answer is kept for a month.

What is alike is put in order by how similar it is, whether the kind is the
same, and how well known and how well liked it is.

## What is sent

The services are told the names of films, shows and artists, and nothing about
who watches. The pictures of what is not on the device are loaded by the
browser from the service that has them. `"suggestions": false` in the
[configuration](configuration.md) turns all of it off.
