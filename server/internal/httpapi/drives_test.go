package httpapi

import (
	"net/http"
	"os"
	"path/filepath"
	"testing"

	"livingroom.cloud/server/internal/system"
)

// plugIn gives the server a home disk and one USB drive, and returns the
// drive's mount point. unplug takes the drive away again.
func plugIn(t *testing.T, s *Server) (mount string, unplug func()) {
	t.Helper()
	home, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	mount, err = filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	plugged := true
	s.Disks = func() []system.Disk {
		disks := []system.Disk{{Name: "Home", Path: home, Mount: "/", Home: true, Total: 100, Free: 40}}
		if plugged {
			disks = append(disks, system.Disk{Name: "My Passport", Path: mount, Mount: mount, USB: true, Total: 1000, Free: 900})
		}
		return disks
	}
	s.USBPower = func() system.USBPower { return system.USBPower{Limited: true, OverCurrent: 2} }
	s.refreshDisks()
	return mount, func() { plugged = false; s.refreshDisks() }
}

func TestDrivesAreListedWithWhatIsChosen(t *testing.T) {
	s, base := testServer(t)
	mount, _ := plugIn(t, s)

	var got struct {
		Drives []struct {
			Name     string `json:"name"`
			Mount    string `json:"mount"`
			Free     uint64 `json:"free"`
			Writable bool   `json:"writable"`
		} `json:"drives"`
		Device    map[string]uint64 `json:"device"`
		Downloads string            `json:"downloads"`
		Power     system.USBPower   `json:"power"`
	}
	getJSON(t, base+"/api/drives", &got)
	if len(got.Drives) != 1 || got.Drives[0].Name != "My Passport" || got.Drives[0].Mount != mount || !got.Drives[0].Writable || got.Drives[0].Free != 900 {
		t.Fatalf("drives = %+v", got.Drives)
	}
	if got.Device["free"] != 40 || got.Downloads != "" || !got.Power.Limited || got.Power.OverCurrent != 2 {
		t.Fatalf("drives answer = %+v", got)
	}
}

func TestPickingADriveForDownloadsAndVideos(t *testing.T) {
	s, base := testServer(t)
	mount, unplug := plugIn(t, s)

	// Only a drive that is plugged in can be picked.
	res, reply := send(t, http.MethodPut, base+"/api/config", "", `{"storage":{"downloads":"/media/Nowhere"}}`)
	if res.StatusCode != http.StatusBadRequest || reply["error"] == "" {
		t.Fatalf("an absent drive: %d %v", res.StatusCode, reply)
	}
	res, reply = send(t, http.MethodPut, base+"/api/config", "", `{"storage":{"downloads":"`+mount+`","videos":"`+mount+`","extra":"x"}}`)
	if res.StatusCode != http.StatusOK {
		t.Fatalf("picking the drive: %d %v", res.StatusCode, reply)
	}
	storage, _ := reply["storage"].(map[string]any)
	if storage["downloads"] != mount || storage["videos"] != mount || storage["extra"] != nil {
		t.Fatalf("storage = %v", storage)
	}

	// A video download goes to the drive, and the library uses its folders.
	dir, err := s.downloadDir("/Videos")
	want := filepath.Join(mount, "Living Room Cloud", "Downloads")
	if err != nil || dir != want {
		t.Fatalf("downloadDir = %q, %v; want %q", dir, err, want)
	}
	if music, err := s.downloadDir("/Music"); err != nil || music == want {
		t.Fatalf("music went to the drive: %q, %v", music, err)
	}
	places := s.drivePlaces()
	shelf := filepath.Join(mount, "Living Room Cloud", "Videos")
	if places.Target != shelf || len(places.Roots) != 1 || places.Roots[0] != want || len(places.Shelves) != 1 {
		t.Fatalf("places = %+v", places)
	}
	if !s.inLibrary(filepath.Join(want, "Film")) {
		t.Fatal("the drive's download folder is not part of the library")
	}

	// Unplugged, downloads go to the device, and the choice is kept.
	unplug()
	if dir, err := s.downloadDir("/Videos"); err != nil || dir != s.Videos.Root {
		t.Fatalf("downloadDir with the drive away = %q, %v", dir, err)
	}
	if places := s.drivePlaces(); places.Target != "" || len(places.Shelves) != 0 {
		t.Fatalf("places with the drive away = %+v", places)
	}
	// Changing one choice while the other drive is away still saves.
	res, reply = send(t, http.MethodPut, base+"/api/config", "", `{"storage":{"downloads":"","videos":"`+mount+`"}}`)
	if res.StatusCode != http.StatusOK {
		t.Fatalf("saving with the drive away: %d %v", res.StatusCode, reply)
	}
	if c := s.storageChoice(); c.Downloads != "" || c.Videos != mount {
		t.Fatalf("choice = %+v", c)
	}
}

func TestMusicGoesWhereDownloadsGoUntilItHasItsOwnPlace(t *testing.T) {
	s, base := testServer(t)
	mount, unplug := plugIn(t, s)
	onDrive := filepath.Join(mount, driveFolder, driveMusic)
	pick := func(storage string) {
		t.Helper()
		if res, reply := send(t, http.MethodPut, base+"/api/config", "", `{"storage":`+storage+`}`); res.StatusCode != http.StatusOK {
			t.Fatalf("picking %s: %d %v", storage, res.StatusCode, reply)
		}
	}
	goesTo := func(want string) {
		t.Helper()
		if got, err := s.downloadDir("/Music"); err != nil || got != want {
			t.Fatalf("music goes to %q, %v, want %q", got, err, want)
		}
	}

	goesTo(s.Music.Root())
	pick(`{"downloads":"` + mount + `"}`)
	goesTo(onDrive)
	if dirs := s.driveMusicDirs(); len(dirs) != 1 || dirs[0] != onDrive {
		t.Fatalf("the music library looks in %v", dirs)
	}
	// A place of its own stays when the downloads move, and the other way
	// around.
	pick(`{"music":""}`)
	goesTo(s.Music.Root())
	pick(`{"downloads":"","music":"` + mount + `"}`)
	goesTo(onDrive)
	pick(`{"downloads":"` + mount + `"}`)
	pick(`{"downloads":""}`)
	goesTo(onDrive)
	if dir, err := s.downloadDir("/Videos"); err != nil || dir != s.Videos.Root {
		t.Fatalf("videos go to %q, %v", dir, err)
	}
	// With the drive away it is the device again.
	unplug()
	goesTo(s.Music.Root())
	if dirs := s.driveMusicDirs(); len(dirs) != 0 {
		t.Fatalf("with the drive away the music library looks in %v", dirs)
	}
}

func TestAReadOnlyDriveCannotBePicked(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("root can write anywhere")
	}
	s, base := testServer(t)
	mount, _ := plugIn(t, s)
	if err := os.Chmod(mount, 0o555); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(mount, 0o755) })
	res, reply := send(t, http.MethodPut, base+"/api/config", "", `{"storage":{"videos":"`+mount+`"}}`)
	if res.StatusCode != http.StatusBadRequest {
		t.Fatalf("a read-only drive: %d %v", res.StatusCode, reply)
	}
}
