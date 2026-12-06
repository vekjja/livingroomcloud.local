# Install on a Raspberry Pi

Works on a **Pi 5**, a **Pi 4**, or a **Pi Zero 2 W** running Raspberry Pi OS.

Provisioning runs from your computer with Ansible. Put the Pi's address in
`ansible/.ansible/hosts` and the SSH details in `ansible/.ansible/ssh.config`,
then:

```sh
pnpm provision    # install and configure everything the server needs
pnpm deploy       # build this checkout and install it on the Pi
```

After the first deploy the Pi keeps itself up to date from published releases
(see [Updates](updates.md)). `pnpm deploy` remains the way to put an
unreleased build on a device.

Provisioning is split into tags, so one part can be applied again on its own,
for example `cd ansible && ansible-playbook playbooks/provision.yml --tags usb`.

| Tag | What it sets up |
| --- | --- |
| `config` | Everything below, plus the server's settings and systemd units. |
| `usb` | Mounting USB drives as they are plugged in. See [USB drives](usb-drives.md). |
| `journal` | Keeping the system log across restarts, up to 64 MB. |
| `deploy` | Building this checkout and installing it. |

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
