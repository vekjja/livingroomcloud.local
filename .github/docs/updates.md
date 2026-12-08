# Updates

The Pi finds new releases on its own and offers to install them. A release that
needs something new from the system around the app, such as a package or a
systemd service, brings that along.

| Update | What it changes | Who starts it |
| --- | --- | --- |
| [The app](#how-a-device-updates) | The server and the dashboard. Every release. | You, from the popup or from Settings. |
| [The system](#system-upgrades) | The packages, services, and settings the app needs. Only some releases. | The Pi, right after the app. |
| [System packages](#system-packages) | The operating system's own updates. | You, from Settings. |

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
    opt The release needs a newer system
        S->>S: Start the system upgrade
        S-->>D: Show how far along it is
    end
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
- **The system follows the app.** When the release needs more from the system
  than the Pi has, the popup says so, and the new version starts a
  [system upgrade](#system-upgrades) once it is running.

### Going back to the previous version

The files an update replaced stay next to the new ones as `livingroom.previous`
and `dashboard.previous`:

```sh
cd ~/.livingroom
mv server/livingroom.previous server/livingroom
rm -rf dashboard && mv dashboard.previous dashboard
sudo systemctl restart livingroom
```

## System upgrades

Most releases change only the app. Now and then one needs something from the
system around it: a package, a systemd unit, a permission, the screen the Pi
starts with. Such a release comes with a system upgrade, and **Settings ›
About › System** shows how far along it is.

```mermaid
sequenceDiagram
    participant S as Server 0.17.0
    participant U as livingroom-upgrade<br/>as root
    participant G as GitHub

    Note over S: Built for the system of 0.17.0
    S->>S: This system is from 0.16.0
    S->>U: Start livingroom-upgrade@0.17.0
    U->>G: Fetch the tag v0.17.0
    U->>U: Run its steps with Ansible
    U-->>S: Which step it is at
    U->>U: Write down 0.17.0
```

- **It starts by itself**, a few seconds after the new version of the app does,
  and takes a minute or a few. The device can be used meanwhile. The server or
  the TV player restarts once if its own service changed.
- **It is provisioning without a computer.** The steps are in
  [`playbooks/upgrade.yml`](../../ansible/playbooks/upgrade.yml), and
  `pnpm provision` runs the same ones. What needs a secret or is about one
  device is not among them.
- **It leaves alone what is yours:** the name of the device, its Wi-Fi networks
  and access point, the passwords and keys, the server's settings,
  qBittorrent, the shell, and a firewall that was turned off.
- **It can be cut short.** Which release the system is from is written down at
  the very end, so a Pi that lost its power or its network starts over. One
  that failed is tried again after half an hour, and then less and less often.
  **Try again** in Settings does it right away.

A Pi that was set up before 0.16.0 needs `pnpm provision` from a computer once
more, which installs the helper. Until then Settings says so, and the app goes
on without the upgrade.

### How it gets to be root

The server has no root access. Provisioning installs a root-owned helper
(`/usr/local/sbin/livingroom-upgrade`), a systemd unit that runs it, and a
PolicyKit rule that lets the server start that unit with a version in its name,
and that version is all the server gets to say. The helper refuses one that is
older than the system it has, takes the steps from that version's tag on
GitHub, and reads what they have to know about the device in
`/etc/livingroom/device.yml`, where only root can write.

Whoever can publish a release can therefore change the system of every device
that installs it, not only the app.

### Looking closer

On the Pi:

```sh
cat /etc/livingroom/system-version              # the release the system is from
journalctl -u 'livingroom-upgrade@*'            # what the last upgrades did
sudo systemctl start livingroom-upgrade@0.17.0  # run one by hand, also again
```

## System packages

**Settings › About › System packages › Update** runs `apt update` and
`apt upgrade` on the device and shows the progress. It is not tied to a release
of Living Room Cloud.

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
