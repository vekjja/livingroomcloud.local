# Plan: share links

Share one video or one song with a link. Whoever has the link can watch or
listen in any browser, without an account. Nothing here is built yet.

- [Sharing something](#sharing-something)
- [Opening a link](#opening-a-link)
- [How it works](#how-it-works)
- [On the device](#on-the-device)
- [On the page](#on-the-page)
- [Between them](#between-them)
- [When something is in the way](#when-something-is-in-the-way)
- [Build order](#build-order)
- [What this assumes](#what-this-assumes)

## Sharing something

**Share** is on a video's page, in a song's menu, and in both players. Only an
admin has it. It opens a small dialog:

| Choice | At first | What it does |
| --- | --- | --- |
| Ask for a password | Off | The link asks for it before anything else. At least 4 characters. |
| Plays only once | Off | The first browser to start it gets it, and then the link is done. |
| Works for | A week | A day, a week, a month, or until it is removed. |

**Share** in the dialog makes the link. A phone then opens its own share sheet
(Messages, WhatsApp, AirDrop and the rest). A computer gets **Copy link**.

A phone only offers its share sheet to a page on https. The dashboard at home
is on plain http, so there the button opens a small page on livingroom.cloud
that has nothing but a **Share** button. The link is handed over in the part of
the address after `#`, which a browser never sends anywhere. Opened through
livingroom.cloud, the dashboard is on https already and the sheet opens
directly.

**Settings › Security › Remote access** lists the links that are out: what each
one is, when it ends, whether it was opened, **Copy** and **Remove**. Removing
one stops whoever is watching.

## Opening a link

A link looks like `https://someonesnewcloud.device.livingroom.cloud/s/4fJ2…`.

| | What is seen | It goes on when |
| --- | --- | --- |
| 1 | A password screen. Only for a link that has one. | The password is right. |
| 2 | The logo, turning 1.8 times a second. | It has been there for a second, and enough has loaded to play without stopping. |
| 3 | The logo speeds up to 6 turns a second, over 0.7 seconds. | It is at 6. |
| 4 | The logo fades, and the player starts. | |

- The logo is drawn as a layered SVG coin, inside the page itself. It turns
  from the first moment, where the 3D one would first be 580 kB to fetch over
  the home's upload.
- `Cloud.js` keeps to 1.5 turns a second, because a bright face that comes
  round more than three times a second is a problem for people with
  photosensitive epilepsy. 1.8 is 3.6 a second. The guideline exempts a small
  picture, so here the logo is at most 170 pixels wide. For somebody who has
  asked their device for less motion it does not turn.
- After ten seconds of loading, a line under it says that it is on its way.

**Sound.** A browser starts nothing with sound until the person has tapped the
page. Typing a password counts as that. Without one the page tries, and if it
is refused a video starts muted under a large **Tap for sound**, and a song
waits under a large play button.

**The controls** are those of the dashboard's players, without the TV:

| | Video | Song |
| --- | --- | --- |
| Play, seek, 10 seconds back and on, volume, mute, speed | Yes | Yes |
| Audio track, subtitles, full screen, picture in picture | Yes | |
| Repeat | Unless it plays only once | Unless it plays only once |
| Play on the TV, casting, AirPlay | No | No |
| Next, previous, suggestions, anything in the library | No | No |

## How it works

```mermaid
sequenceDiagram
    participant O as Owner
    participant D as Device
    participant R as Relay
    participant V as Visitor

    O->>D: Share this video
    D-->>O: The link
    D->>R: I have links out
    O->>V: The link, by message
    V->>R: GET /s/4fJ2…
    R->>D: The same, marked as a visitor's
    D-->>V: The page, with the logo
    V->>D: Open it (with the password, if it has one)
    D-->>V: A pass, for this one video
    V->>D: The video, with the pass
    Note over V,D: A link that plays once is now this browser's
```

The device makes the links, keeps them, and decides who gets in. The relay only
learns whether a device has links out, and the website learns nothing.

## On the device

Links are kept in `shares.json` in the data folder, readable only by the
server, as `remote.json` is. No database is needed, so a link works on a device
without one.

```json
{
  "id": "k3v9",
  "token": "22 characters, made at random",
  "kind": "video",
  "path": "/Videos/Movies/…",
  "passwordHash": "as for the terminal's password",
  "once": true,
  "made": 0,
  "ends": 0,
  "claim": { "passHash": "…", "at": 0 },
  "opened": 0
}
```

| Request | Who | What it does |
| --- | --- | --- |
| `GET /api/shares` | Admin | The links that are out. |
| `POST /api/shares` | Admin | Makes one. Only for a video or a song that is in the library, never for any other file. |
| `POST /api/shares/remove` | Admin | Ends one, and what is being watched with it. |
| `GET /s/{token}` | Anyone | The page. |
| `GET /s/{token}/picture` | Anyone | The poster or cover, for the preview in a message. Not for a link with a password. |
| `POST /s/api/open` | Anyone | `{token, password}` is answered with a pass. |
| `GET /s/api/stream`, `repackage`, `tracks`, `subtitles`, `picture` | A pass | The video or the song. |
| `POST /s/api/ended` | A pass | It played to its end. |

- **The media requests are the ones there are.** A wrapper, `shared`, finds the
  pass, sets `path` to what that link is for over anything the visitor sent, and
  calls the handler the dashboard uses. Nothing about streaming is written
  twice, and a pass can reach no other file.
- **The token is only in the link and in the body of `open`.** Media addresses
  carry the pass, which the log already leaves out.
- **A password** uses `auth.Gate`: the same hash, and the same lockout after
  wrong guesses, counted for each link.
- **A link follows its file.** Renaming, converting and moving to a drive
  already tell the catalog (`Relocate`) and the music library (`Where`). Links
  listen there too. Deleting the file ends the link.
- **No more than three visitors at once**, so a link that gets around does not
  take the whole of the home's upload.

### A link that plays once

- It is used by the first request for the video itself. A message app that
  opens the link to make a preview does not use it, and neither does a wrong
  password or a browser that finds it cannot play the file.
- From then on it is that browser's, which may pause, rewind and reload. It
  is over when the video has played to its end, or 12 hours after it began.
- The claim is written to disk, so a restart of the device does not lock the
  viewer out.
- Somebody determined can still record their screen. Nothing on the web
  prevents that.

## On the page

A page of its own, `share.html`, is a second entry in the Vite build. A visitor
gets the player and not the dashboard, and no fonts from outside.

| New | What it is |
| --- | --- |
| `src/share/SharePage.js` | The steps above, from the password to the player. |
| `src/share/SpinningLogo.js` | The logo, at a speed it is given. |
| `src/share/ShareVideo.js`, `ShareSong.js` | The players. |
| `src/components/share/ShareDialog.js` | The dialog in the dashboard. |
| `src/components/deviceSettings/SharedLinks.js` | The list in Settings. |
| `src/utils/shares.js` | The requests, and the share sheet. |

The players are put together from the parts there are: `videoPlayback.js`,
`remuxStream.js`, `directPlay.js`, `PlayerControls.js`, `PlayerPanel.js`,
`useAudio.js`, `useFullscreen`, `usePlayerKeys` and `mediaSession.js`.
`MoviePlayerModule.js` itself is left alone: most of its 1,500 lines are the TV,
the library, resuming and converting, which a visitor has none of.

Those parts ask for addresses through `videoLibrary.js`, which knows only the
dashboard's. They are given the addresses instead, so that the dashboard hands
them its own and the share page hands them `/s/api/…`. The share page never uses
`apiRequest`, which signs the person out on a `401`.

## Between them

Today the relay sends a device nothing from somebody who is not signed in. This
makes one exception:

- **Only under `/s/` and `/static/`**, and only for a device that says it has
  links out. The device says so as it connects and whenever that changes. With
  no links out it is as closed as it is today.
- **The relay marks those requests** with `X-Livingroom-Remote-Share: 1` and
  sets the role to viewer, whether or not the browser is also signed in. The
  device answers a marked request for anything else with `404`. That is checked
  on both sides.
- **An older device never says it has links**, so nothing changes for it.
- The relay limits how many requests one address can make, and adds headers
  that keep the page out of search engines and the link out of `Referer`.

The website and the relay also need groundwork of their own before any device
answers strangers. It is planned in that repository, in
`docs/share-links-plan.md`, and is released first.

## When something is in the way

| | What happens |
| --- | --- |
| Remote access is off, or the device is not linked | **Share** says so, and leads to the setting. Links that are out sleep until it is on again. Unlinking removes them. |
| The device is renamed | Its address changes, so links that are out stop working. The rename dialog says how many. |
| The device is offline | The page says so and tries again by itself. |
| The link has ended, was used, was removed, or never existed | The same page for all of them: "This link has had its moment." |
| The video is not converted | It plays where it can, as at home. Where it cannot, the page names browsers that can. The dialog warns before the link is made. |

## Build order

Each step works and is tested by itself.

| | Step | Where | Size | Done when |
| --- | --- | --- | --- | --- |
| 1 | Groundwork, and letting visitors through | Site, relay | Medium | Tests show a visitor reaches `/s/` and nothing else, also while signed in. |
| 2 | Links and passes | Device server | Medium | Tests cover passwords, lockouts, playing once, ending, renaming, and asking for another file. |
| 3 | The page, the logo, and video | Dashboard | Large | A film plays from a link through a real relay, in Chrome, Safari and on an iPhone. |
| 4 | Songs | Dashboard | Small | The same for a song. |
| 5 | The dialog, the share sheet, and the list | Dashboard, site | Medium | A phone shares from home and from outside. |
| 6 | Documentation and release | Both | Small | The site is released first, then the device. |

## What this assumes

- Only admins share. Viewers and downloaders do not.
- "For one second" is the least time the logo shows, so that a fast connection
  still sees it.
- A link ends after a week unless another time is picked.
- A link always goes through livingroom.cloud, so it works anywhere, and uses
  the home's upload.
- A whole season, an album or a playlist is not part of this.
