Living Room Cloud
=================

This is the repository for the Living Room Cloud.

It is a cloud-based server that runs on a Raspberry Pi.

Releases and updates
--------------------

The git tag is the version. Nothing else is edited to make a release.

```sh
git tag v0.5.0
git push origin v0.5.0
```

Pushing the tag runs `.github/workflows/release.yml`. It tests the server,
builds the dashboard and the server with that version stamped into both, and
publishes a GitHub release with one bundle per architecture and a
`SHA256SUMS` file:

```
livingroom-0.5.0-linux-arm64.tar.gz    64-bit Raspberry Pi OS
livingroom-0.5.0-linux-arm.tar.gz      32-bit Raspberry Pi OS
SHA256SUMS
```

Each bundle holds the server as `livingroom` and the dashboard as
`dashboard/`. `sh scripts/build-release.sh` builds the same files locally
into `dist/`.

Version numbers follow semantic versioning: raise the patch number for a fix,
the minor number for a feature, and the major number for a change that needs
work on the device. A tag with a suffix, such as `v0.6.0-rc.1`, is published
as a pre-release and is never offered to a device.

A build that is not on a tag is named after the last tag and its distance
from it, for example `0.5.0+3.gabc1234`. `pnpm deploy` installs such a build.
It is not offered `0.5.0` as an update, and it is offered `0.5.1`.

### How a device updates

The server asks GitHub for the latest release a minute after it starts and
every twelve hours after that. **Settings › About › Check for updates** asks
now. When the release is newer than what is running, every open dashboard
shows a popup that offers to install it.

Installing downloads the bundle for the device, checks it against
`SHA256SUMS`, runs the new server once to confirm it starts and reports the
right version, and then swaps the server and the dashboard into place. The
server exits and systemd starts the new one. The versions that were replaced
stay next to the new ones as `livingroom.previous` and `dashboard.previous`.
To go back by hand:

```sh
cd ~/.livingroom
mv server/livingroom.previous server/livingroom
rm -rf dashboard && mv dashboard.previous dashboard
sudo systemctl restart livingroom
```

Two optional settings in `livingroomcloud.config` change where releases come
from: `updateRepo` (`owner/name`, default `seemywingz/livingroom.cloud`) and
`updateToken`, a GitHub token with read access, needed only when the
repository is private.

### System packages

**Settings › About › System packages › Update** runs `apt update` and
`apt upgrade` on the device and shows the progress. The server has no root
access, so provisioning installs a root-owned helper
(`/usr/local/sbin/livingroom-system-update`), a systemd unit that runs it,
and a PolicyKit rule that lets the server start that one unit. Run
`pnpm provision` once on a device that was set up before this existed.
