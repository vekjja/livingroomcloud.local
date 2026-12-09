#!/bin/sh
# Names the machine after the device: livingroom-hostname kevins-den
#
# Started as root by livingroom-hostname@<name>.service when the device is
# given a new name in the dashboard. The server makes the network name from
# that name, and cannot set it itself because it has no root access. This
# sets the host name, the line in /etc/hosts that sudo looks the machine up
# by, and the name Avahi answers to at home as <name>.local.
set -eu

name="${1:-}"
case "$name" in
  # The letters are spelled out: in some locales a-z takes in capitals too.
  "" | -* | *- | *[!abcdefghijklmnopqrstuvwxyz0123456789-]*)
    echo "Not a network name: $name" >&2
    exit 1
    ;;
esac
if [ "${#name}" -gt 63 ]; then
  echo "A network name is at most 63 letters: $name" >&2
  exit 1
fi

hostnamectl set-hostname "$name"
sed -i '/^127\.0\.1\.1[[:space:]]/d' /etc/hosts
printf '127.0.1.1\t%s\n' "$name" >>/etc/hosts
# Avahi takes the new name when it starts again.
systemctl try-restart avahi-daemon.service
