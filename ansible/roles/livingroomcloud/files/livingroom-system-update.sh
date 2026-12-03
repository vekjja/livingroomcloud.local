#!/bin/sh
# Upgrades the operating system packages: apt update, then apt upgrade.
#
# Started as root by livingroom-system-update.service when someone presses
# "Update" for system packages in the dashboard. The server cannot run apt
# itself because it has no root access, so it asks systemd to start that
# unit, and this script reports back through two files the server reads:
#
#   /run/livingroom-update/status   one line per step, parsed by the server
#   /run/livingroom-update/log      everything apt printed, for a person
#
# The status lines are:
#
#   phase:refreshing      package lists are being downloaded
#   count:<n>             how many packages will be upgraded
#   phase:installing      apt is downloading and installing
#   dlstatus:... and pmstatus:...   written by apt itself, with a percentage
#   done:<exit code>      always the last line
set -u

dir=/run/livingroom-update
status="$dir/status"
log="$dir/log"

mkdir -p "$dir"
chmod 755 "$dir"
: > "$status"
: > "$log"
chmod 644 "$status" "$log"

say() { printf '%s\n' "$*" >> "$status"; }

# The last line is written however the script ends, so the dashboard never
# waits on a run that has already stopped.
trap 'say "done:$?"' EXIT

export DEBIAN_FRONTEND=noninteractive
# apt writes its percentages with the decimal mark of the locale.
export LC_ALL=C

# Wait for another apt, such as the nightly unattended upgrade, to finish.
lock="-o DPkg::Lock::Timeout=300"
# Never stop to ask about a changed config file: keep the one on the device.
keep="-o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold"

say "phase:refreshing"
# shellcheck disable=SC2086
apt-get $lock update >> "$log" 2>&1 || exit 1

# --with-new-pkgs makes this "apt upgrade": it may install a new package an
# upgrade needs, such as a new kernel, but it never removes one.
# shellcheck disable=SC2086
count=$(apt-get $lock --simulate --with-new-pkgs upgrade 2>> "$log" | grep -c '^Inst ')
say "count:$count"
[ "$count" -gt 0 ] || exit 0

say "phase:installing"
# shellcheck disable=SC2086
apt-get $lock $keep --yes --with-new-pkgs -o APT::Status-Fd=3 upgrade 3>> "$status" >> "$log" 2>&1 || exit 1
exit 0
