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
pnpm lint                     # mistakes in the dashboard, which also fail a build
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
[`ansible/inventory/hosts.yml`](../../ansible/inventory/hosts.yml). It uses
no `sudo` while the server there is running. See
[Install on a Raspberry Pi](install.md).

## Changing the system around the app

Ansible is run from [`ansible/`](../../ansible), where its paths start:

| Where | What is there |
| --- | --- |
| `ansible.cfg` | How Ansible runs from a computer, over SSH. |
| `inventory/hosts.yml` | The devices, and how to sign in to them. |
| `.secrets/` | The vault's password and the device's `sudo` password. Never committed. |
| `requirements.yml` | The collections a computer needs besides `ansible-core`. |
| `playbooks/` | `provision.yml`, `upgrade.yml`, `deploy.yml`, and the values they share in `group_vars/all.yml`. |
| `roles/` | The steps, a role for each part. What a role copies to a device is in its `files/` and `templates/`. |
| `device/` | How a device runs `upgrade.yml` on itself: its own `ansible.cfg` and list of hosts. |

What a device needs besides the app is set up by Ansible. Where a new step goes
decides how it reaches a device:

| Put it in | When | It arrives |
| --- | --- | --- |
| [`playbooks/upgrade.yml`](../../ansible/playbooks/upgrade.yml) | A package, a systemd unit, a permission: what every device needs the same way. | On its own, as a [system upgrade](updates.md#system-upgrades) with the next release, and with `pnpm provision`. |
| [`playbooks/provision.yml`](../../ansible/playbooks/provision.yml) | It needs a secret, or is about one device. | With `pnpm provision` from a computer only. |

The top of `upgrade.yml` says what a step in there may do. `pnpm provision` runs
it on a test device along with the rest. To see what a checkout on the device
would change there, without changing it:

```sh
sudo LIVINGROOM_VERSION=0.0.0 sh ansible/device/upgrade.sh --check --diff
```

[Releasing](../RELEASING.md#system-upgrades) has how to try a whole upgrade, from
the tag on, before it is released.

## Releasing

A change reaches devices through a release. [RELEASING.md](../RELEASING.md)
has the whole process.
