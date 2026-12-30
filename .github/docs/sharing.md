# Sharing a video or a song

A link lets somebody watch one video or listen to one song in their browser,
without an account. They get a player and nothing else of the device.

To let somebody use the whole dashboard, put them
[on the couch](remote-access.md) instead.

## Make a link

[Remote access](remote-access.md) has to be on, and the device linked to an
account: people open links through livingroom.cloud. Only an admin makes
links.

**Share** is on a movie's or an episode's page, in a song's menu, and on both
players: a button of its own beside the three dots, also while the TV plays.

| Choice | At first | What it does |
| --- | --- | --- |
| **Ask for a password** | Off | The link asks for it before anything else. At least 4 characters. |
| **Start partway in** | Off | The link opens at a moment you pick. See [below](#a-link-that-starts-partway-in). |
| **Plays only once** | Off | Whoever starts it first has it. See [below](#a-link-that-plays-once). |
| **Works for** | A week | A day, a week, a month, or always. |

A phone then opens its own share sheet, and a computer copies the link. A
phone's browser only has a share sheet for pages on https. The dashboard at
home is not on https, so there the button opens a small page on
livingroom.cloud that has one.

**Settings › Security › Shared links** lists the links that are out, with
**Remove** for each. Removing one stops whoever is watching.

## Open a link

1. A link with a password asks for it.
2. The logo turns while enough loads to play without stopping.
3. It speeds up, and the video or the song starts.

A browser starts nothing with sound until somebody has tapped the page. After
a password, that has been done. Otherwise a video may start muted under **Tap
for sound**, and a song wait under its play button.

The player has everything the dashboard's has but the TV, [other
devices](casting.md), and the rest of the library.

## What to know

- **Anyone with the link can open it.** Give one a password, or have it play
  once, when that matters.
- **It uses your upload.** Three people can watch or listen at once, over all
  your links. The next one is asked to wait.
- **A link follows its file** when it is renamed, converted, or moved to a
  drive in the dashboard. One renamed in **Files** is not followed.
- **Renaming the device ends its links**, as its address changes. Unlinking it
  from its account removes them. With remote access off, they sleep.
- **A video that is not converted** plays where the browser knows the format,
  as it does at home.

### A link that starts partway in

- From a player, the moment that is playing is offered. From a video's page,
  it is where you left off. Slide to another, or type it, as `1:23` or
  `1:02:03`.
- The time is the end of the link, as `#t=83`, in seconds. Whoever has the
  link can take it off or change it, and can still go back to the start in the
  player: it says where to begin, and keeps nothing from them.
- The device does not keep the time, so **Shared links** lists the link
  without it.

### A link that plays once

- It is used when somebody starts it. A preview in a message does not use it,
  nor does a wrong password, or a browser that cannot play the file.
- From then on it is that browser's, which can pause, rewind, and load the
  page again. It is over when the video or song ends, or after 12 hours.
- Nothing on the web keeps somebody from recording their screen.

## Working on it

| Part | Where |
| --- | --- |
| The links, the passes, and what plays once | [`server/internal/share`](../../server/internal/share) |
| The requests of an admin (`/api/shares`) and of a visitor (`/s/`) | [`server/internal/httpapi/share.go`](../../server/internal/httpapi/share.go) |
| The page a link opens | [`share.html`](../../share.html) and [`src/share`](../../src/share) |
| The dialog | [`src/components/share`](../../src/components/share) |

Links are in `shares.json` in the data folder, which only the server reads.

Whoever opens a link gives its token, with the password if there is one, and
gets a **pass**. Media requests carry the pass. The server works out from it
which file is meant, and answers with the same handlers the dashboard uses. A
pass opens no other file, and the token is never in an address that is logged.

The relay lets people who are not signed in as far as `/s/` and the page's own
scripts, and only on a device that has told it that links are out. It marks
those requests with `X-Livingroom-Remote-Share`, and the device answers a marked
request for nothing else.

The logo turns 1.8 times a second and shows a face twice a turn, which is more
often than a large bright picture may flash without danger to people with
photosensitive epilepsy. It is kept small for that reason, and still for anyone
who has asked for less motion.
