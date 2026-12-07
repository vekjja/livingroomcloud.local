package httpapi

// USB drives, and the two things one can be picked for: where downloads
// go, and where new videos are saved.
//
// On a drive the server keeps to one folder, "Living Room Cloud", holding
// "Downloads" and "Videos". The video library watches the first like its
// download folder and lists the second like its own shelf, on every drive
// that has them, for as long as the drive is plugged in. Anything else on
// the drive is left alone, and is reached through the file browser like any
// other disk.
//
// The choice is stored as the drive's mount point, such as
// "/media/My Passport", in "storage" in the settings. Empty means this
// device. With the chosen drive unplugged, both go to the device until it is
// back.

import (
	"errors"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"livingroom.cloud/server/internal/system"
	"livingroom.cloud/server/internal/videos"
)

const (
	driveFolder    = "Living Room Cloud"
	driveDownloads = "Downloads"
	driveVideos    = "Videos"
)

// storageChoice is the drive picked for downloads and the one for new
// videos, by mount point. Empty is this device.
type storageChoice struct {
	Downloads string `json:"downloads"`
	Videos    string `json:"videos"`
}

func (s *Server) storageChoice() storageChoice {
	storage := s.Config.Texts("storage")
	return storageChoice{Downloads: storage["downloads"], Videos: storage["videos"]}
}

// usbDrives is the USB drives that are plugged in and mounted.
func (s *Server) usbDrives() []system.Disk {
	var out []system.Disk
	for _, disk := range s.Disks() {
		if disk.USB && disk.Mount != "" {
			out = append(out, disk)
		}
	}
	return out
}

func driveMounted(drives []system.Disk, mount string) bool {
	if mount == "" {
		return false
	}
	for _, d := range drives {
		if samePath(d.Mount, mount) {
			return true
		}
	}
	return false
}

func samePath(a, b string) bool {
	return filepath.Clean(a) == filepath.Clean(b)
}

// writable reports whether the server can save files in dir.
func writable(dir string) bool {
	probe, err := os.CreateTemp(dir, ".livingroom-write-*")
	if err != nil {
		return false
	}
	probe.Close()
	os.Remove(probe.Name())
	return true
}

// drivePlaces is what the video library uses on USB drives: the download
// folder and the shelf on each drive that has them, and the chosen drive's
// shelf for new videos while it is plugged in. The chosen drives get their
// folders made.
func (s *Server) drivePlaces() videos.Places {
	choice := s.storageChoice()
	var p videos.Places
	for _, d := range s.usbDrives() {
		home := filepath.Join(d.Mount, driveFolder)
		downloads := filepath.Join(home, driveDownloads)
		shelf := filepath.Join(home, driveVideos)
		if samePath(d.Mount, choice.Downloads) {
			if err := os.MkdirAll(downloads, 0o755); err != nil {
				slog.Warn("💽 could not make the download folder on the drive", "drive", d.Name, "err", err)
			}
		}
		if isDir(downloads) {
			p.Roots = append(p.Roots, downloads)
		}
		if samePath(d.Mount, choice.Videos) {
			if err := os.MkdirAll(shelf, 0o755); err != nil {
				slog.Warn("💽 could not make the video folder on the drive", "drive", d.Name, "err", err)
			} else {
				p.Target = shelf
			}
		}
		if isDir(shelf) {
			p.Shelves = append(p.Shelves, shelf)
		}
	}
	return p
}

// driveDownloadDir is the download folder on the drive picked for
// downloads, or "" when none is picked or it is not plugged in.
func (s *Server) driveDownloadDir() string {
	choice := s.storageChoice()
	// The download list asks this on every poll. With no drive picked,
	// which is the usual case, the disks are not looked for at all.
	if choice.Downloads == "" || !driveMounted(s.usbDrives(), choice.Downloads) {
		return ""
	}
	return filepath.Join(choice.Downloads, driveFolder, driveDownloads)
}

// onDriveFolder reports whether full is inside a drive's "Living Room
// Cloud" folder, which the video library watches.
func (s *Server) onDriveFolder(full string) bool {
	for _, d := range s.usbDrives() {
		if contains(filepath.Join(d.Mount, driveFolder), full) {
			return true
		}
	}
	return false
}

// contains reports whether target is root or below it.
func contains(root, target string) bool {
	rel, err := filepath.Rel(filepath.Clean(root), filepath.Clean(target))
	return err == nil && rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator))
}

// errDriveGone is a drive picked in the settings that is not plugged in.
var errDriveGone = errors.New("That drive isn't plugged in. Plug it in and try again.")

// checkStorage looks at a "storage" settings change. Each choice is this
// device, a USB drive that is plugged in and can be written to, or what was
// already chosen, so changing one while the other drive is away still
// saves. It answers with only the two choices.
func (s *Server) checkStorage(value any) (map[string]any, error) {
	change, ok := value.(map[string]any)
	if !ok {
		return nil, errors.New("The storage settings could not be read")
	}
	now := s.storageChoice()
	drives := s.usbDrives()
	pick := func(key, current string) (string, error) {
		raw, present := change[key]
		if !present {
			return current, nil
		}
		mount, _ := raw.(string)
		if mount == "" || samePath(mount, current) {
			return mount, nil
		}
		if !driveMounted(drives, mount) {
			return "", errDriveGone
		}
		if !writable(mount) {
			return "", errors.New("That drive is read-only, so nothing can be saved on it")
		}
		return filepath.Clean(mount), nil
	}
	downloads, err := pick("downloads", now.Downloads)
	if err != nil {
		return nil, err
	}
	videosOn, err := pick("videos", now.Videos)
	if err != nil {
		return nil, err
	}
	return map[string]any{"downloads": downloads, "videos": videosOn}, nil
}

// listDrives tells the dashboard about the USB drives: each one plugged
// in, what is picked for downloads and new videos, and whether the board is
// short of power for USB.
func (s *Server) listDrives(w http.ResponseWriter, _ *http.Request) {
	type driveInfo struct {
		Name     string `json:"name"`
		Mount    string `json:"mount"`
		Total    uint64 `json:"total"`
		Used     uint64 `json:"used"`
		Free     uint64 `json:"free"`
		Writable bool   `json:"writable"`
	}
	// One look at the disks answers both: the drives, and this device.
	out := []driveInfo{}
	var device map[string]uint64
	for _, d := range s.Disks() {
		if d.USB && d.Mount != "" {
			out = append(out, driveInfo{
				Name: d.Name, Mount: d.Mount, Total: d.Total, Used: d.Used, Free: d.Free,
				Writable: writable(d.Mount),
			})
		}
		if d.Home {
			device = map[string]uint64{"total": d.Total, "used": d.Used, "free": d.Free}
		}
	}
	choice := s.storageChoice()
	writeJSON(w, http.StatusOK, map[string]any{
		"drives":    out,
		"device":    device,
		"downloads": choice.Downloads,
		"videos":    choice.Videos,
		"power":     s.USBPower(),
	})
}
