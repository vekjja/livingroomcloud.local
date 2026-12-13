#!/bin/sh
# Starts the server again after "pnpm deploy" put a new one in its place.
#
# It runs as the server's own account, with no root. That account may not
# restart a systemd unit, but it may signal its own process, and systemd starts
# a server again that did not end cleanly (Restart=on-failure in its unit):
#
#   - A server that knows SIGUSR1, which is 0.23.1 and later, finishes what it
#     is answering and ends the way it does after an update.
#   - An older one takes no notice of the signal, and is killed after half a
#     minute. systemd takes that for a failure too.
set -eu

unit=livingroom

main_pid() {
	systemctl show --property MainPID --value "$unit"
}

old=$(main_pid)
if [ "${old:-0}" -le 0 ]; then
	echo "The server is not running, and starting it takes root: sudo systemctl start $unit" >&2
	exit 1
fi

kill -USR1 "$old"
how=""
waited=0
while kill -0 "$old" 2>/dev/null; do
	# It gives what it is answering five seconds, and a busy library takes a
	# few more to put down what it is doing.
	if [ "$waited" -eq 30 ]; then
		kill -KILL "$old" 2>/dev/null || true
		how=", after it had to be killed"
	fi
	if [ "$waited" -ge 45 ]; then
		echo "The server would not stop. See: journalctl -u $unit -n 50" >&2
		exit 1
	fi
	sleep 1
	waited=$((waited + 1))
done

# systemd waits two seconds before it starts the server again.
waited=0
until new=$(main_pid) && [ "${new:-0}" -gt 0 ] && [ "$new" != "$old" ] &&
	[ "$(systemctl is-active "$unit")" = active ]; do
	if [ "$waited" -ge 30 ]; then
		echo "The server did not come back. See: journalctl -u $unit -n 50" >&2
		exit 1
	fi
	sleep 1
	waited=$((waited + 1))
done

echo "The server restarted$how."
