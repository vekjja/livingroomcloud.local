package httpapi

// Your own folders: places on the disks, such as "/media/My Passport/Movies",
// that already held videos or music. They are picked in Settings › Storage
// and kept in "folders" in the settings. The libraries list what is in them
// where it is, for as long as the folder is there, and leave the folders as
// they are: see the videos package's folders.go.

import (
	"encoding/json"
	"errors"
	"fmt"
	"path/filepath"

	"livingroom.cloud/server/internal/system"
)

// mostFolders is how many folders can be picked.
const mostFolders = 24

// mediaFolder is one folder of your own and what is looked for in it.
type mediaFolder struct {
	Path   string `json:"path"`
	Videos bool   `json:"videos"`
	Music  bool   `json:"music"`
}

func (s *Server) mediaFolders() []mediaFolder {
	var folders []mediaFolder
	_ = s.Config.Decode("folders", &folders)
	return folders
}

// folderDirs is the folders for music, or for videos, that are there now.
// One on a drive that is unplugged is not.
func (s *Server) folderDirs(music bool) []string {
	var dirs []string
	for _, f := range s.mediaFolders() {
		if (music && f.Music || !music && f.Videos) && isDir(f.Path) {
			dirs = append(dirs, f.Path)
		}
	}
	return dirs
}

// checkFolders looks at a "folders" settings change, which is the whole
// list. A folder that is already on it stays, also while its drive is
// unplugged. A new one has to be a folder on one of the disks the file
// browser opens, outside the libraries' own folders, and not inside
// another one that is looked through for the same.
func (s *Server) checkFolders(value any) ([]mediaFolder, error) {
	var asked []mediaFolder
	b, err := json.Marshal(value)
	if err == nil {
		err = json.Unmarshal(b, &asked)
	}
	if err != nil {
		return nil, errors.New("The folders could not be read")
	}
	if len(asked) > mostFolders {
		return nil, fmt.Errorf("That's a lot of folders! %d is the most", mostFolders)
	}
	known := map[string]bool{}
	for _, f := range s.mediaFolders() {
		known[filepath.Clean(f.Path)] = true
	}
	s.refreshDisks()
	out := []mediaFolder{}
	for _, f := range asked {
		path := filepath.Clean(f.Path)
		name := filepath.Base(path)
		if !f.Videos && !f.Music {
			return nil, fmt.Errorf("Pick videos, music, or both for %s", name)
		}
		if !known[path] {
			if err := s.newFolder(path); err != nil {
				return nil, err
			}
		}
		for _, other := range out {
			shared := f.Videos && other.Videos || f.Music && other.Music
			switch {
			case !shared:
			case samePath(other.Path, path):
				return nil, fmt.Errorf("%s is in there already", name)
			case contains(other.Path, path):
				return nil, fmt.Errorf("%s is inside %s, which is in there already", name, filepath.Base(other.Path))
			case contains(path, other.Path):
				return nil, fmt.Errorf("%s is inside %s already. Take it out first, then add %s", filepath.Base(other.Path), name, name)
			}
		}
		out = append(out, mediaFolder{Path: path, Videos: f.Videos, Music: f.Music})
	}
	return out, nil
}

// newFolder says why path cannot be one of your folders, or nil.
func (s *Server) newFolder(path string) error {
	full, err := s.Files.Plain().Resolve(path)
	if err != nil || !filepath.IsAbs(path) || !samePath(full, path) {
		return errors.New("That folder can't be used. Pick one on a drive in Files")
	}
	if !isDir(path) {
		return errors.New("That folder isn't there any more")
	}
	// The libraries' folders on the device, and the folder they have on
	// each drive. What is in those is listed already. A drive's can be in
	// one of your folders, as when the whole drive is picked: it is left
	// out when that is looked through.
	var device, drives []string
	if s.Videos != nil {
		device = append(device, s.Videos.Root, s.Videos.Shelf)
	}
	if s.Music != nil {
		device = append(device, s.Music.Root())
	}
	for _, d := range s.usbDrives() {
		drives = append(drives, filepath.Join(d.Mount, driveFolder))
	}
	for _, dir := range append(device, drives...) {
		if dir != "" && contains(dir, path) {
			return errors.New("That one's in your library already")
		}
	}
	for _, dir := range device {
		if dir != "" && contains(path, dir) {
			return errors.New("That folder holds the device's own library. Pick a folder inside it instead")
		}
	}
	return nil
}

// folderInfo is one of your folders as Settings shows it.
type folderInfo struct {
	Path   string `json:"path"`
	Name   string `json:"name"`
	Videos bool   `json:"videos"`
	Music  bool   `json:"music"`
	// Disk is the name of the disk it is on, and Home says that is this
	// device's own.
	Disk string `json:"disk"`
	Home bool   `json:"home,omitempty"`
	// There says it can be looked through now. Looked says the videos have
	// been looked for since, so that none means there are none.
	There      bool `json:"there"`
	Looked     bool `json:"looked"`
	VideoCount int  `json:"videoCount"`
	SongCount  int  `json:"songCount"`
}

// folderStatus is each of your folders: where it is, whether it is there,
// and how much of it is in the libraries.
func (s *Server) folderStatus(disks []system.Disk) []folderInfo {
	folders := s.mediaFolders()
	out := make([]folderInfo, len(folders))
	paths := make([]string, len(folders))
	for i, f := range folders {
		paths[i] = f.Path
		out[i] = folderInfo{Path: f.Path, Name: filepath.Base(f.Path), Videos: f.Videos, Music: f.Music, There: isDir(f.Path)}
		// The disk is the one mounted deepest above it.
		deepest := -1
		for _, d := range disks {
			if d.Mount != "" && contains(d.Mount, f.Path) && len(d.Mount) > deepest {
				deepest = len(d.Mount)
				out[i].Disk, out[i].Home = d.Name, d.Home
			}
		}
	}
	if s.Videos != nil {
		for i, count := range s.Videos.FolderCounts(paths) {
			out[i].VideoCount, out[i].Looked = count.Videos, count.Looked
		}
	}
	if s.Music != nil {
		for i, count := range s.Music.FolderCounts(paths) {
			out[i].SongCount = count
		}
	}
	return out
}
