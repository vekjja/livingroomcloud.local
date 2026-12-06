# Updates

The Pi finds new releases on its own and offers to install them.

## How a device updates

```mermaid
sequenceDiagram
    participant D as Dashboard
    participant S as Server on the Pi
    participant G as GitHub Releases

    S->>G: Is there a newer release?
    G-->>S: v0.2.0
    S-->>D: Show the update popup
    D->>S: Update now
    S->>G: Download the bundle and SHA256SUMS
    S->>S: Verify checksum, test-run the new server, swap files
    S-->>D: Restarting
    Note over S: systemd starts the new version
    D->>D: Reload into 0.2.0
```

- **Checks** happen a minute after the server starts and every twelve hours
  after that. **Settings › About › Check for updates** asks right away.
- **Release news** comes through livingroom.cloud when remote access is on.
  The release workflow tells the site, the relay tells each connected device,
  and each device checks GitHub within the next two minutes, at a random
  moment so they do not all ask at once. The message is only a nudge: the
  release is still read from GitHub and verified as on any other check.
- **The popup** appears on every open dashboard when a newer release exists.
  "Later" hides it for that version in that browser; the update stays available
  in Settings.
- **Nothing is replaced until it is proven.** The download must match its
  checksum, and the new server must start and report the right version, before
  the old files are moved aside.
- **Provisioning is not part of an update.** A release that needs a new system
  service, such as mounting USB drives, says so in its notes; run
  `pnpm provision` once for it.

### Going back to the previous version

The files an update replaced stay next to the new ones as `livingroom.previous`
and `dashboard.previous`:

```sh
cd ~/.livingroom
mv server/livingroom.previous server/livingroom
rm -rf dashboard && mv dashboard.previous dashboard
sudo systemctl restart livingroom
```

## System packages

**Settings › About › System packages › Update** runs `apt update` and
`apt upgrade` on the device and shows the progress.

The server has no root access, so provisioning installs a root-owned helper
(`/usr/local/sbin/livingroom-system-update`), a systemd unit that runs it, and a
PolicyKit rule that lets the server start that one unit and nothing else.

## Releases

**A release is a pull request.** Work lands on `dev`. A pull request from `dev`
into `main` titled `Release v0.2.0` is the release: the title is the version
and the description is the release notes. Merging runs
[`release.yml`](../workflows/release.yml), which tests the server, builds the
dashboard and the server with the version stamped into both, tags the merge
commit, and publishes a GitHub release:

```
livingroom-0.2.0-linux-arm64.tar.gz    64-bit Raspberry Pi OS
livingroom-0.2.0-linux-arm.tar.gz      32-bit Raspberry Pi OS
SHA256SUMS
```

**The git tag is the version.** Nothing in the repository is edited to make a
release, and nobody creates the tag by hand. [RELEASING.md](../RELEASING.md)
has the whole process.

## Versions and livingroom.cloud

The server and the dashboard are one version: they ship in one bundle, and the
dashboard opened remotely is served by the device itself.

The website and relay at livingroom.cloud have **their own version numbers**,
and the two are not kept in step. What a device and the relay say to each other
is a protocol with a version of its own, `1` today. The relay keeps serving
older devices, because a device is only updated when its owner taps Update. If
a device ever becomes too old, the relay says so and the dashboard asks for an
update. What works with what, and the rules, are in
[docs/versions.md](https://github.com/vekjja/livingroom.cloud/blob/main/docs/versions.md).
