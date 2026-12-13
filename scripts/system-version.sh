#!/bin/sh
# Prints which release the system in this checkout is from.
#
# The system is what surrounds the app on a device: the packages, the systemd
# units, the settings. Most releases change only the app. A device compares
# this version with that of the system it has, and upgrades its system when
# this one is newer.
#
# Like the version itself, it is not written down anywhere. git knows when the
# steps of an upgrade last changed. Going back through the releases, it is the
# last one in a row that has the same steps as this checkout. When the newest
# release already differs, the system is new in the version being built.
set -eu

cd "$(dirname "$0")/.."

# What ansible/playbooks/upgrade.yml is made of. What is only used to provision
# a device from a computer is taken out again, so that a change there does not
# send every device through an upgrade for nothing.
set -- \
  ansible/device \
  ansible/playbooks/upgrade.yml \
  ansible/playbooks/group_vars \
  ansible/roles \
  ':(exclude)ansible/roles/shell' \
  ':(exclude)ansible/roles/qbittorrent' \
  ':(exclude)ansible/roles/wifi/tasks/link.yml' \
  ':(exclude)ansible/roles/wifi/files/livingroom-wifi-best.py' \
  ':(exclude)ansible/roles/deploy' \
  ':(exclude)ansible/roles/livingroomcloud/tasks/deploy.yml' \
  ':(exclude)ansible/roles/livingroomcloud/tasks/settings.yml'

system=$(sh scripts/version.sh)
for tag in $(git tag --merged HEAD --sort=-version:refname --list 'v[0-9]*' | grep -Ex 'v[0-9]+\.[0-9]+\.[0-9]+'); do
  git diff --quiet "$tag" -- "$@" || break
  system=${tag#v}
done
printf '%s\n' "$system"
