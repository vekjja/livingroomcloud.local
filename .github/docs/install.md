# Install on a Raspberry Pi

Works on a **Pi 5**, a **Pi 4**, or a **Pi Zero 2 W** with a freshly written
Raspberry Pi OS.

Provisioning runs from your computer with Ansible. Put the Pi's address in
[`ansible/inventory/hosts.yml`](../../ansible/inventory/hosts.yml), with the
account and the SSH key to sign in with, and two passwords in
`ansible/.secrets/`, one in each file and neither ever committed:

| File | What is in it |
| --- | --- |
| `become_password` | The password of the Pi's account, for `sudo`. |
| `vault_password` | The password of the vault, which the secrets in [`group_vars/all.yml`](../../ansible/playbooks/group_vars/all.yml) are encrypted with. |

Then:

```sh
pnpm provision    # install and configure everything the server needs
pnpm deploy       # build this checkout and install it on the Pi
```

After the first deploy the Pi keeps itself up to date from published releases,
and its system too (see [Updates](updates.md)). `pnpm deploy` remains the way to
put an unreleased build on a device, and `pnpm provision` the way to change what
is in [`group_vars/all.yml`](../../ansible/playbooks/group_vars/all.yml).

`pnpm deploy` is a playbook of its own,
[`playbooks/deploy.yml`](../../ansible/playbooks/deploy.yml), for a Pi that
`pnpm provision` has finished on; on any other it stops at once and says so.
It uses no `sudo` while the server is running: the server and the dashboard
are in the home folder of the server's account, and the server starts again
when that account signals it. Only a server that is not running, as on a Pi's
first deploy, is started with `sudo`. A deploy checks that the new server runs
on the Pi before it takes the place of the one that is running. What is around
the server, such as its systemd unit, is not part of a deploy: `pnpm
provision` installs that.

`pnpm provision` works through the list below from the top, so a new Pi that
stops part way has the most important parts, and running it again carries on
from there. To do the whole list and the deploy in one go, run
`cd ansible && ansible-playbook playbooks/provision.yml` with no tags.

Each part has a tag, so it can be applied again on its own, for example
`cd ansible && ansible-playbook playbooks/provision.yml --tags usb`.

| Order | Tag | What it sets up |
| --- | --- | --- |
| 1 | `link` | A fast, steady link to the network. See [The network comes first](#the-network-comes-first). |
| 2 | `packages` | Everything the device needs from apt, in one install. |
| 3 | `system` | The device's name, `sudo` asking for the password in each terminal, and the system log kept across restarts, up to 64 MB (`journal` for the log alone). |
| 4 | `firewall` | A firewall that lets in only what the device serves. |
| 5 | `access-point` | The Wi-Fi the device shares when it cannot join a network, and the server's permission to manage Wi-Fi. |
| 6 | `usb` | Mounting USB drives as they are plugged in. See [USB drives](usb-drives.md). |
| 7 | `database` | Postgres, for the video library. |
| 8 | `tv` | Playing on a TV plugged into HDMI, and the boot splash (`splash` for the splash alone). See [TV](tv.md). |
| 9 | `upgrade` | How the Pi upgrades its own system from here on. See [System upgrades](updates.md#system-upgrades). |
| 10 | `server` | The server's systemd units and its settings. |
| 11 | `downloads` | qBittorrent. |
| 12 | `shell` | zsh and dotfiles for the server's account and for root. |
| 13 | `deploy` | Building this checkout and installing it. |

Parts 2 to 10 are in
[`playbooks/upgrade.yml`](../../ansible/playbooks/upgrade.yml), which the Pi also
runs by itself when a release changes them. The rest, the server's settings
among it, needs a secret or is about this one device, and only ever runs from a
computer.

Two tags cover several parts: `config` is everything but `deploy`, which is
what `pnpm provision` runs, and `network` is `link`, `firewall`, and
`access-point`.

## The network comes first

Everything after the first step is a download, so provisioning starts by
making the link as good as it can be:

- **No sleeping.** The radio's power saving is turned off. It adds delay to
  every packet and can drop a busy link.
- **The best access point.** The radio moves to a 5 GHz access point with a
  good signal, or else to the strongest one of its network. Many routers give
  their 5 GHz band a name of its own, such as `home` and `home-5G`: the Pi
  follows the router to that name with the password it already has, and saves
  it ahead of the first one. A move that does not work is undone.
- **A patient apt.** Downloads that stall or drop are tried again, and the
  install carries on from where it stopped.

Then it checks that the Pi can reach the package servers, and stops with a
plain message if it cannot.

To leave the radio where it is, add `--skip-tags link`. To pick again by
hand, run `sudo livingroom-wifi-best` on the Pi, or
`livingroom-wifi-best --look` to see what it would do.

## Wi-Fi at startup

NetworkManager joins the saved Wi-Fi networks by itself. The server watches and
only steps in when that does not work:

- With no saved network, or none in range, the Pi shares the **Living Room
  Cloud** access point within about half a minute of starting. Join it and open
  `http://10.0.0.10` to choose a network.
- A saved network that is in range but does not connect gets about 45 seconds
  before the access point starts.
- An access point the Pi started this way goes back to a saved network by
  itself once one is in range and no device is connected to the access point.
  An access point you start from Settings stays until you join a network or
  restart the Pi.
- With a network cable plugged in, the Pi does not start the access point by
  itself.

**Settings › Network › Join another network** lists the networks the Pi has
joined before, even before a search. Choosing one joins it with the password
the Pi already has. If that password has changed, choose **Use another
password**; the Pi also asks for it when the saved one does not work.

The server only manages Wi-Fi on a machine that has the `livingroom-ap`
NetworkManager profile, which provisioning installs. Set
`LIVINGROOM_WIFI=manual` in the server's environment to manage Wi-Fi yourself.

A drive running at USB 3 speed can drown out 2.4 GHz Wi-Fi; see
[USB drives](usb-drives.md#wi-fi).
