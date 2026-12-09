#!/bin/sh
# Plays on the TV: runs mpv straight on the HDMI output, with no desktop.
#
# Started by livingroom-tv.service on the first console, in place of the
# login prompt. mpv shows nothing by itself. The Living Room Cloud server
# tells it what to play through the socket below, and the dashboard is the
# remote. Settings a person may want to change are in /etc/livingroom/tv.conf.
set -u

mpv=/usr/bin/mpv
conf=/etc/livingroom/tv.conf
socket=/run/livingroom-tv/mpv.sock
console=/dev/tty1
# The resolution picked in the dashboard, such as 1920x1080. The server
# writes it here and ends mpv, and the unit starts this script again.
chosen=/var/lib/livingroom-tv/mode

# The keyboard does nothing from here on. In this mode the kernel hands key
# presses on without acting on them, so Ctrl+Alt+F2 opens no other console
# and Ctrl+Alt+Del does not restart the machine. mpv is told below not to
# read keys either. The unit sets the keyboard back when this stops.
kbd_mode -f -s -C "$console" 2>/dev/null || echo "livingroom-tv: could not turn the keyboard off" >&2

# What the kernel hands on in this mode is each key's number, and the console
# reads some of those as Ctrl keys: Enter's is Ctrl+\, which kills mpv, 2's is
# Ctrl+C, and ['s is Ctrl+Z, which would freeze it. So the console takes them
# as plain bytes nobody reads, and does not print them on the screen either.
stty -F "$console" -isig -icanon -iexten -echo -ixon 2>/dev/null || echo "livingroom-tv: could not quiet the console" >&2

# Wait for a screen. mpv gives up when it starts with none plugged in, and a
# device that never gets one should only wait here.
screen=""
said=""
while [ -z "$screen" ]; do
    for status in /sys/class/drm/card*-HDMI-A-*/status; do
        [ -r "$status" ] || continue
        if [ "$(cat "$status")" = connected ]; then
            screen=${status%/status}
            break
        fi
    done
    [ -n "$screen" ] && break
    [ -n "$said" ] || echo "livingroom-tv: waiting for a screen on HDMI"
    said=yes
    sleep 3
done

# /sys/class/drm/card1-HDMI-A-1 is output HDMI-A-1 of /dev/dri/card1.
name=${screen##*/}
card=${name%%-*}
connector=${name#*-}
echo "livingroom-tv: playing on $connector ($card)"

# What this mpv knows. The option names differ between the version in
# Raspberry Pi OS 12 and the one in 13, and mpv stops on a name it does not
# know, so the ones that differ are only passed when they are listed.
options=$("$mpv" --no-config --list-options 2>/dev/null)
knows() { printf '%s\n' "$options" | grep -q "^ *--$1 "; }

set -- "--drm-connector=$connector"
# A Pi 4 and a Pi 5 have two graphics cards, and only one has the HDMI
# outputs. Which number it gets changes from one start to the next.
if knows drm-device && [ -e "/dev/dri/$card" ]; then
    set -- "$@" "--drm-device=/dev/dri/$card"
fi

# The screen is driven at the resolution it asks for. One picked in the
# dashboard comes first, as long as this screen offers it: a choice made for
# another TV is not forced on this one. tv.conf may set drm-mode as well.
mode=""
if [ -r "$chosen" ]; then
    mode=$(head -n 1 "$chosen" | tr -cd '0-9x')
fi
if [ -n "$mode" ] && grep -qsx "$mode" "$screen/modes"; then
    echo "livingroom-tv: at $mode, as chosen in the dashboard"
    set -- "$@" "--drm-mode=$mode"
fi

# mpv's own on-screen tools are for a keyboard, and each one takes memory.
for tool in load-stats-overlay load-console load-auto-profiles \
    load-select load-positioning load-commands load-context-menu; do
    if knows "$tool"; then
        set -- "$@" "--$tool=no"
    fi
done
# The console went by another name before mpv 0.40, which newer ones still
# take, with a warning.
if ! knows load-console && knows load-osd-console; then
    set -- "$@" "--load-osd-console=no"
fi

exec "$mpv" --no-config --include="$conf" \
    --idle=yes --force-window=yes \
    --input-ipc-server="$socket" \
    --input-terminal=no --input-default-bindings=no \
    --input-vo-keyboard=no --input-cursor=no \
    --osc=no --ytdl=no --quiet \
    --image-display-duration=inf \
    --audio-fallback-to-null=yes \
    "$@"
