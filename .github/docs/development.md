# Development

You need **Go**, **Node.js**, and **pnpm**. ffmpeg and PostgreSQL are optional:
without them the server still runs, but videos are not converted and the
library has no saved details.

```sh
pnpm install
pnpm dev
```

The dashboard opens on <http://localhost:3000> and talks to the server on port
8080. Music is read from `~/Music` and videos from `~/Videos` or `~/Movies`.

```sh
cd server && go test ./...    # server tests
pnpm build                    # production dashboard into build/
```

## Playing on the TV

To try [playing on the TV](tv.md) without a Pi, run mpv in a window and point
the server at it:

```sh
mpv --idle --force-window --input-ipc-server=/tmp/livingroom-tv.sock
LIVINGROOM_TV_SOCKET=/tmp/livingroom-tv.sock pnpm dev
```

## Remote access

See [Remote access › Working on it](remote-access.md#working-on-it).

## A device of your own

`pnpm deploy` builds this checkout and installs it on the Pi named in
`ansible/.ansible/hosts`. See [Install on a Raspberry Pi](install.md).

## Releasing

A change reaches devices through a release. [RELEASING.md](../RELEASING.md)
has the whole process.
