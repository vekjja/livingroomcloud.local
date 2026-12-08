# Suggestions

The video library and Music suggest what is next, from what was watched and
played on the device.

- **You might like** is what is on the device already and has not been started,
  or not been played lately. It opens and plays like anything else.
- **Not here yet** is what is not on the device. Pressing one opens Torrent
  Search with it already searched for, and from a result you pick the files and
  where they go. The cross on a card takes that suggestion away for good. Only
  an admin and a downloader get this row, and only when the device can
  download. Use it for what you have the right to download.

When the last episode on the device was watched and there is another season,
that season comes first.

The page of a film or a show has **More like this**, and the page of an artist
has **Similar artists** and the albums that are missing. The player has them as
well: under the controls on a phone, over the picture when a film has ended,
and at the end of the queue for music.

## Where they come from

| Service | What it is asked |
| --- | --- |
| [Wikipedia](https://en.wikipedia.org) and [Wikidata](https://www.wikidata.org) | Which films and shows are like one, with a picture and a few words about each. |
| [TVmaze](https://www.tvmaze.com/api) | Which seasons of a show have been shown. |
| [Deezer](https://developers.deezer.com) | Which artists are like one, and which albums they made. |

None of them needs a key or an account. The device starts from the last twelve
films and shows and the eight artists that are played most. It asks with pauses
in between, so the first suggestions take a minute or two to show. Each answer
is kept for a month.

What is alike is put in order by how similar it is, whether the kind is the
same, how well known it is, and how many of the things you watched or played
lead to it. Without the internet, **You might like** still has what is on the
device and of the kinds you watch or play.

## What is sent

The services are told the names of films, shows and artists, and nothing about
who watches. The pictures in **Not here yet** are loaded by the browser from
the service that has them. `"suggestions": false` in the
[configuration](configuration.md) turns all of it off.
