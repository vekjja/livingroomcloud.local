#!/bin/sh
# Runs playbooks/upgrade.yml on the device itself, from a copy of the release.
#
# Started as root by /usr/local/sbin/livingroom-upgrade, which is from the last
# release that changed it. So this file stays where it is, under this name, and
# goes on working with what that script gives it:
#
#   LIVINGROOM_VERSION   the release this is a copy of
#   LIVINGROOM_STATUS    the file the dashboard reads the progress from
#
# Whatever is put after it goes to ansible-playbook. On a device, this shows
# what an upgrade from a checkout would change, and changes nothing:
#
#   sudo LIVINGROOM_VERSION=0.16.0 sh ansible/device/upgrade.sh --check --diff
set -eu

cd "$(dirname "$0")/.."

: "${LIVINGROOM_VERSION:?the release this is a copy of, for example 0.16.0}"
# What an upgrade has to know about this device, from when it was provisioned.
values="${LIVINGROOM_DEVICE:-/etc/livingroom/device.yml}"

# systemd starts a service with neither of these, and Ansible needs both.
export HOME="${HOME:-/root}" LC_ALL=C.UTF-8
export ANSIBLE_CONFIG="$PWD/device/ansible.cfg"

exec ansible-playbook \
	--extra-vars "@$values" \
	--extra-vars "system_version=$LIVINGROOM_VERSION" \
	playbooks/upgrade.yml "$@"
