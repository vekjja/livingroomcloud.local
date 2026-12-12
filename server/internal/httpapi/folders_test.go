package httpapi

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"livingroom.cloud/server/internal/system"
)

// putFolders sends the whole list of folders, as Settings does.
func putFolders(t *testing.T, base string, folders ...mediaFolder) (int, map[string]any) {
	t.Helper()
	b, err := json.Marshal(map[string]any{"folders": folders})
	if err != nil {
		t.Fatal(err)
	}
	res, reply := send(t, http.MethodPut, base+"/api/config", "", string(b))
	return res.StatusCode, reply
}

func TestPickingYourOwnFolders(t *testing.T) {
	s, base := testServer(t)
	mount, unplug := plugIn(t, s)
	movies := filepath.Join(mount, "Movies")
	music := filepath.Join(mount, "Music")
	for _, dir := range []string{movies, music, filepath.Join(mount, driveFolder, driveVideos), filepath.Join(movies, "Pixar"), filepath.Join(mount, ".hidden")} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
	}

	refused := map[string][]mediaFolder{
		"neither kind":           {{Path: movies}},
		"not there":              {{Path: filepath.Join(mount, "Nowhere"), Videos: true}},
		"on no disk":             {{Path: t.TempDir(), Videos: true}},
		"a hidden one":           {{Path: filepath.Join(mount, ".hidden"), Videos: true}},
		"the device's library":   {{Path: s.Videos.Root, Videos: true}},
		"the drive's own folder": {{Path: filepath.Join(mount, driveFolder, driveVideos), Videos: true}},
		"one inside another":     {{Path: movies, Videos: true}, {Path: filepath.Join(movies, "Pixar"), Videos: true}},
		"one around another":     {{Path: filepath.Join(movies, "Pixar"), Videos: true}, {Path: movies, Videos: true}},
	}
	for name, folders := range refused {
		if code, reply := putFolders(t, base, folders...); code != http.StatusBadRequest || reply["error"] == "" {
			t.Errorf("%s: %d %v", name, code, reply)
		}
	}

	// The whole drive, for music, holds a folder for videos, and the
	// device's own folder on the drive.
	code, reply := putFolders(t, base, mediaFolder{Path: movies, Videos: true}, mediaFolder{Path: mount, Music: true})
	if code != http.StatusOK {
		t.Fatalf("picking two: %d %v", code, reply)
	}
	if got := s.mediaFolders(); len(got) != 2 || got[0].Path != movies || !got[0].Videos || got[0].Music || got[1].Path != mount || !got[1].Music {
		t.Fatalf("stored %+v", got)
	}
	if dirs := s.folderDirs(false); len(dirs) != 1 || dirs[0] != movies {
		t.Fatalf("for videos: %v", dirs)
	}
	if p := s.drivePlaces(); len(p.Folders) != 1 || p.Folders[0] != movies {
		t.Fatalf("the video library's folders: %+v", p)
	}

	var drives struct {
		Folders []folderInfo `json:"folders"`
	}
	getJSON(t, base+"/api/drives", &drives)
	if len(drives.Folders) != 2 || drives.Folders[0].Name != "Movies" || drives.Folders[0].Disk != "My Passport" || !drives.Folders[0].There {
		t.Fatalf("drives say %+v", drives.Folders)
	}

	// With the drive unplugged the folders stay picked, and are not there.
	unplug()
	if err := os.RemoveAll(mount); err != nil {
		t.Fatal(err)
	}
	if code, reply := putFolders(t, base, mediaFolder{Path: movies, Videos: true}); code != http.StatusOK {
		t.Fatalf("taking one out while unplugged: %d %v", code, reply)
	}
	if dirs := s.folderDirs(false); len(dirs) != 0 {
		t.Fatalf("an unplugged folder is looked through: %v", dirs)
	}
	getJSON(t, base+"/api/drives", &drives)
	if len(drives.Folders) != 1 || drives.Folders[0].There {
		t.Fatalf("drives say %+v", drives.Folders)
	}
}

func TestYourFolderMayNotHoldTheDevicesLibrary(t *testing.T) {
	s, base := testServer(t)
	// The disk is the folder the device's libraries are in.
	media := filepath.Dir(s.Videos.Root)
	s.Disks = func() []system.Disk { return []system.Disk{{Name: "Home", Path: media, Mount: "/", Home: true}} }
	s.refreshDisks()
	code, reply := putFolders(t, base, mediaFolder{Path: media, Videos: true})
	if message, _ := reply["error"].(string); code != http.StatusBadRequest || !strings.Contains(message, "own library") {
		t.Fatalf("%d %v", code, reply)
	}
}
