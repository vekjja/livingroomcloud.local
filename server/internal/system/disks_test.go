package system

import (
	"os"
	"path/filepath"
	"testing"
)

func TestDisksFromHomeAndExternal(t *testing.T) {
	home := filepath.Join(string(filepath.Separator), "Users", "ada")
	disks := disksFrom([]rawMount{
		{id: "1:1", point: "/", total: 100, used: 40, free: 60},
		{id: "1:1", point: filepath.Join(string(filepath.Separator), "System", "Volumes", "Data"), total: 100, used: 40, free: 60},
		{id: "2:2", point: filepath.Join(string(filepath.Separator), "Volumes", "Backup"), total: 50, used: 10, free: 40},
	}, home)
	if len(disks) != 2 {
		t.Fatalf("disks = %#v", disks)
	}
	if !disks[0].Home || disks[0].Path != home || disks[0].Name != "Home" || disks[0].Mount != "/" {
		t.Fatalf("home disk = %#v", disks[0])
	}
	if disks[1].Name != "Backup" || disks[1].Path != disks[1].Mount {
		t.Fatalf("external = %#v", disks[1])
	}
}

func TestDisksSkipFirmware(t *testing.T) {
	home := filepath.Join(string(filepath.Separator), "home", "livingroomcloud")
	firmware := filepath.Join(string(filepath.Separator), "boot", "firmware")
	disks := disksFrom([]rawMount{
		{id: "1:1", point: string(filepath.Separator), total: 100, used: 40, free: 60},
		{id: "8:1", point: firmware, total: 5, used: 1, free: 4},
	}, home)
	if len(disks) != 1 || !disks[0].Home {
		t.Fatalf("disks = %#v", disks)
	}
}

func TestParseMountInfo(t *testing.T) {
	id, point, source, ok := parseMountInfo(`36 35 8:1 / /home rw,relatime - ext4 /dev/sda1 rw`)
	if !ok || id != "8:1" || point != "/home" || source != "/dev/sda1" {
		t.Fatalf("parsed %q %q %q %v", id, point, source, ok)
	}
	_, point, source, ok = parseMountInfo(`40 35 8:2 / /Volumes/My\040Disk rw - ext4 /dev/sdb1 rw`)
	if !ok || point != "/Volumes/My Disk" || source != "/dev/sdb1" {
		t.Fatalf("escaped %q %q", point, source)
	}
	if blockSource("tmpfs") || blockSource("/dev/loop0") || !blockSource("/dev/sda1") {
		t.Fatal("block source filter")
	}
}

func TestDiscoverFindsHome(t *testing.T) {
	home, err := os.UserHomeDir()
	if err != nil {
		t.Fatal(err)
	}
	disks := Discover(home)
	if len(disks) == 0 {
		t.Fatal("no disks")
	}
	for _, disk := range disks {
		if disk.Home && disk.Path == home && disk.Total > 0 {
			return
		}
	}
	t.Fatalf("home disk missing: %#v", disks)
}
