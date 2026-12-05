#!/bin/bash
# Mounts a USB drive for Living Room Cloud, and unmounts it when it goes.
#
#   livingroom-usb mount sda1
#   livingroom-usb unmount sda1
#
# udev starts livingroom-usb@sda1.service when a USB drive with a filesystem
# on it appears (90-livingroom-usb.rules), and systemd stops the service when
# the drive is pulled out or the machine shuts down.
#
# A drive is mounted at /media/<its label>. The dashboard lists it under that
# name. On a filesystem with no owners of its own (FAT, exFAT, NTFS) the
# server's account owns everything, so it can save there. On a Linux
# filesystem a drive that is new and empty is handed to that account; one
# that already holds files keeps its owners.
set -euo pipefail

user="${LIVINGROOM_USER:?LIVINGROOM_USER is not set}"
action="${1:?mount or unmount}"
name="${2:?a device name such as sda1}"
dev="/dev/${name}"
base=/media

say() { echo "livingroom-usb: $*"; }

# mounted_at prints where the device is mounted, if it is. The list form
# prints the path as it is; the raw form would escape a space as \x20.
mounted_at() { findmnt -ln -S "$dev" -o TARGET 2>/dev/null | head -n1 || true; }

# mount_point picks /media/<label>, or /media/USB drive, with a number on
# the end when another drive already has that name.
mount_point() {
	local label="$1" clean point n=2
	clean=$(printf '%s' "$label" | tr -d '\000-\037/' | sed -e 's/^[. ]*//' -e 's/[ ]*$//')
	[ -n "$clean" ] || clean="USB drive"
	point="$base/$clean"
	while mountpoint -q "$point" || { [ -e "$point" ] && [ -n "$(ls -A "$point" 2>/dev/null)" ]; }; do
		point="$base/$clean $n"
		n=$((n + 1))
	done
	printf '%s' "$point"
}

# empty_drive reports a drive with nothing on it but lost+found.
empty_drive() {
	local entry
	for entry in "$1"/* "$1"/.[!.]* "$1"/..?*; do
		[ -e "$entry" ] || continue
		[ "$(basename "$entry")" = "lost+found" ] && continue
		return 1
	done
	return 0
}

do_mount() {
	[ -b "$dev" ] || { say "$dev is gone"; exit 0; }
	# The system disk, or a drive somebody mounted by hand, is left alone.
	if [ -n "$(mounted_at)" ]; then
		say "$dev is already mounted at $(mounted_at)"
		exit 0
	fi
	local fstype label uid gid point opts
	fstype=$(blkid -o value -s TYPE "$dev" 2>/dev/null || true)
	label=$(blkid -o value -s LABEL "$dev" 2>/dev/null || true)
	uid=$(id -u "$user")
	gid=$(id -g "$user")
	case "$fstype" in
	vfat) opts="uid=$uid,gid=$gid,umask=0002,utf8,flush,noatime" ;;
	exfat) opts="uid=$uid,gid=$gid,umask=0002,noatime" ;;
	ntfs | ntfs3) fstype=ntfs3 opts="uid=$uid,gid=$gid,umask=0002,noatime,prealloc" ;;
	ext2 | ext3 | ext4 | btrfs | xfs | f2fs) opts="noatime" ;;
	hfsplus) opts="uid=$uid,gid=$gid,umask=0002,noatime" ;;
	*)
		say "$dev holds ${fstype:-nothing we know}; not mounting it"
		exit 0
		;;
	esac
	point=$(mount_point "$label")
	mkdir -p "$point"
	if ! mount -t "$fstype" -o "$opts" "$dev" "$point"; then
		# Windows marks an NTFS drive that was not ejected. Clear the mark
		# and try again, then settle for reading it.
		if [ "$fstype" = ntfs3 ] && command -v ntfsfix >/dev/null && ntfsfix -d "$dev" >/dev/null 2>&1 &&
			mount -t "$fstype" -o "$opts" "$dev" "$point"; then
			:
		elif mount -t "$fstype" -o "ro,$opts" "$dev" "$point"; then
			say "$dev could only be mounted read-only"
		else
			rmdir "$point" 2>/dev/null || true
			say "$dev could not be mounted"
			exit 1
		fi
	fi
	# A new Linux drive belongs to root. Hand it over while it is empty.
	case "$fstype" in
	ext2 | ext3 | ext4 | btrfs | xfs | f2fs)
		if [ "$(stat -c %u "$point")" = 0 ] && empty_drive "$point"; then
			chown "$uid:$gid" "$point"
		fi
		;;
	esac
	say "mounted $dev (${fstype}, \"${label}\") at $point"
}

do_unmount() {
	local point
	point=$(mounted_at)
	[ -n "$point" ] || exit 0
	case "$point" in
	"$base"/*) ;;
	*) exit 0 ;;
	esac
	sync -f "$point" 2>/dev/null || true
	umount "$point" 2>/dev/null || umount -l "$point"
	rmdir "$point" 2>/dev/null || true
	say "unmounted $dev from $point"
}

case "$action" in
mount) do_mount ;;
unmount) do_unmount ;;
*)
	echo "usage: livingroom-usb mount|unmount <device name>" >&2
	exit 2
	;;
esac
