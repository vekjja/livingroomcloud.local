#!/bin/sh
# Upgrades the system under Living Room Cloud to the one a release was made
# for: the packages, the systemd units, and the settings around the app.
#
#   livingroom-upgrade 0.16.0
#
# Started as root by livingroom-upgrade@0.16.0.service when the server finds
# that it was built for a newer system than the one it is running on. The
# server cannot do this itself because it has no root access, and it only gets
# to name the release. The steps come from that release's tag on GitHub, and
# what they have to know about this device from /etc/livingroom, where only
# root can write.
#
# This script only fetches the release and hands over to it. How an upgrade is
# done is in ansible/device/upgrade.sh of that release, so a device is not
# stuck with the ways of the release it was set up with. A release replaces
# this script too.
#
# It reports back through two files the server reads:
#
#   /run/livingroom-upgrade/status   one line per step, parsed by the server
#   /run/livingroom-upgrade/log      everything that was printed, for a person
#
# The log is in the journal as well: journalctl -u 'livingroom-upgrade@*'
#
# The status lines are:
#
#   phase:downloading     the release is being fetched
#   phase:installing      its steps are running
#   count:<n>             how many steps there are
#   task:<i>:<name>       the step it is at
#   error:<message>       why it did not work
#   done:<exit code>      always the last line
set -u

version="${1:-}"
repo="${LIVINGROOM_REPO:-vekjja/livingroomcloud.local}"

dir=/run/livingroom-upgrade
status="$dir/status"
log="$dir/log"
work=/var/lib/livingroom-upgrade
installed=/etc/livingroom/system-version

# What the server named goes into an address and a path below, so it is a
# version and nothing else.
case "$version" in
*[!0-9A-Za-z.-]*) version="" ;;
esac
if ! printf '%s\n' "$version" | grep -Eqx '[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?'; then
	echo "usage: livingroom-upgrade <version>, for example 0.16.0" >&2
	exit 2
fi

mkdir -p "$dir"
chmod 755 "$dir"

# One at a time. Another one that is running keeps its status and its log.
exec 9> "$dir/lock"
if ! flock -n 9; then
	echo "livingroom-upgrade: another upgrade is running" >&2
	exit 1
fi

: > "$status"
: > "$log"
chmod 644 "$status" "$log"

say() { printf '%s\n' "$*" >> "$status"; }

# The last line is written however the script ends, so the dashboard never
# waits on a run that has already stopped.
finish() {
	code=$?
	rm -rf "$work"
	cat "$log"
	say "done:$code"
}
trap finish EXIT
trap 'exit 143' TERM INT HUP

fail() {
	say "error:$*"
	echo "livingroom-upgrade: $*" >> "$log"
	exit 1
}

# The same version, the way dpkg orders them: 0.16.0-rc.1 comes before 0.16.0,
# and what follows a "+" does not count.
plain() { printf '%s' "${1%%+*}" | tr - '~'; }

# Going back is not something a release is tested for. And whoever gets to
# name a release should not be able to bring an old mistake back with it.
now=$(head -n 1 "$installed" 2> /dev/null)
if [ -n "$now" ] && dpkg --compare-versions "$(plain "$version")" lt "$(plain "$now")"; then
	fail "The system is already at $now, which is newer than $version."
fi

say "phase:downloading"
url="https://github.com/$repo.git"
tag="refs/tags/v$version"
# git must not stop to ask for a name and a password, and gives up on a
# connection that has gone quiet.
export HOME=/root GIT_TERMINAL_PROMPT=0 GIT_HTTP_LOW_SPEED_LIMIT=500 GIT_HTTP_LOW_SPEED_TIME=60

# The network may still be coming up, so this is patient: five minutes or so.
tries=0
while :; do
	git ls-remote --exit-code "$url" "$tag" >> "$log" 2>&1
	answer=$?
	[ "$answer" -ne 0 ] || break
	# 2 is an answer, and the answer is no.
	[ "$answer" -ne 2 ] || fail "There is no release $version at github.com/$repo."
	tries=$((tries + 1))
	[ "$tries" -lt 15 ] || fail "GitHub could not be reached to fetch the upgrade."
	sleep 20
done

# On disk, and not in /tmp, which is memory on a device that has little. A run
# that was cut off has left its copy here.
rm -rf "$work"
mkdir -m 700 "$work" || fail "There is no room to fetch the upgrade."
tries=0
until git -c advice.detachedHead=false clone --depth 1 --branch "v$version" "$url" "$work/release" >> "$log" 2>&1; do
	rm -rf "$work/release"
	tries=$((tries + 1))
	[ "$tries" -lt 3 ] || fail "The upgrade could not be downloaded."
	sleep 20
done

steps="$work/release/ansible/device/upgrade.sh"
[ -f "$steps" ] || fail "Release $version has no system upgrade in it."

say "phase:installing"
# The lock is this script's alone: a program the steps leave running would
# hold on to it.
LIVINGROOM_VERSION="$version" LIVINGROOM_STATUS="$status" sh "$steps" >> "$log" 2>&1 9>&-
