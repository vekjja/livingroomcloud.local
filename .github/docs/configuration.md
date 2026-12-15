# Configuration

The server reads `livingroomcloud.config` from the folder it starts in, then
`~/.livingroomcloud.config`. Pass `-config <file>` or set `LIVINGROOM_CONFIG` to
use another file. Every setting is optional.

```json
{
  "listen": ":8080",
  "music": "~/Music",
  "videos": "~/Videos",
  "tmdbToken": ""
}
```

| Setting | Default | What it is |
| --- | --- | --- |
| `listen` | `:80` on the Pi, `:8080` elsewhere | Address the server listens on. |
| `music` | `~/Music` | Music library folder. |
| `videos` | `~/Videos` | Video library folder. |
| `data` | `~/.livingroom` | Settings, converted videos, and download state. |
| `dashboard` | `~/Dashboard`, or `build/` in a checkout | Folder holding the built dashboard. |
| `log` | `livingroom.log` in the data folder | Log file. |
| `database` | the local `livingroomcloud` database | PostgreSQL connection string for the library catalog. |
| `tmdbToken` | none | Read access token of an account at [The Movie Database](https://www.themoviedb.org/settings/api), which posters, plots, ratings, and the suggestions for films and shows come from. It is free for use at home. Provisioning takes it from `tmdb_token` under `secrets` in [`group_vars/all.yml`](../../ansible/playbooks/group_vars/all.yml), where it is encrypted with Ansible Vault. |
| `musicLookup` | `true` | Ask the iTunes Search API for the albums and covers that songs do not say themselves, and LRCLIB for the lyrics of a song when they are opened. `false` keeps the names of your music on the device. |
| `suggestions` | `true` | Ask The Movie Database and Deezer what is like the things you watch and play. `false` keeps those names on the device. See [Suggestions](suggestions.md). |
| `qbitUrl`, `qbitUser`, `qbitPassword` | none | Where qBittorrent's WebUI is and how to sign in. |
| `updateRepo` | `vekjja/livingroomcloud.local` | GitHub repository releases come from, as `owner/name`. Provisioning sets it from `update_repo` in [`group_vars/all.yml`](../../ansible/playbooks/group_vars/all.yml), which [system upgrades](updates.md#system-upgrades) use as well. |
| `updateToken` | none | GitHub token with read access. Needed only for a private repository. System upgrades need a public one. |
| `tvSocket` | `/run/livingroom-tv/mpv.sock` | Where the mpv that plays on the TV listens for the server. `LIVINGROOM_TV_SOCKET` in the environment sets it too. |
| `relayUrl` | `https://cloud.livingroom.cloud` | The relay used for remote access. `LIVINGROOM_RELAY` in the environment sets it too. |

## Environment

| Variable | What it does |
| --- | --- |
| `LIVINGROOM_CONVERT=always` | Converts every video a browser cannot play as it arrives, instead of when asked. |
| `LIVINGROOM_WIFI=manual` | Leaves Wi-Fi to you: the server does not start the access point. |
