package system

import (
	"io/fs"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

// MediaUsage reports the media library.
// A library on its own disk uses that disk's usage. A library on the system
// disk reports how many bytes the folders themselves hold, so it does not
// repeat the system disk chart.
func MediaUsage(paths []string) (total, used, free uint64) {
	base := firstPath(paths)
	total, volUsed, free := DiskUsage(base)
	if total == 0 {
		return 0, 0, 0
	}
	if base != "" && !sameDevice(base, systemRoot()) {
		return total, volUsed, free
	}
	n := librarySize(paths)
	if n > total {
		n = total
	}
	return total, n, total - n
}

func systemDisk(dataRoot string) string {
	if sameDevice(dataRoot, systemRoot()) || dataRoot == "" {
		return systemRoot()
	}
	return dataRoot
}

func systemRoot() string { return "/" }

func firstPath(paths []string) string {
	for _, p := range paths {
		if p != "" {
			return p
		}
	}
	return ""
}

type libCache struct {
	mu    sync.Mutex
	key   string
	at    time.Time
	n     uint64
	ready bool
	busy  bool
}

var libraries libCache

func librarySize(paths []string) uint64 {
	key := strings.Join(paths, "\n")
	libraries.mu.Lock()
	fresh := libraries.ready && libraries.key == key && time.Since(libraries.at) < 45*time.Second
	n := libraries.n
	if libraries.key != key {
		n = 0
		libraries.ready = false
	}
	start := !libraries.busy && !fresh
	if start {
		libraries.busy = true
		libraries.key = key
	}
	libraries.mu.Unlock()
	if start {
		go refreshLibrarySize(key, paths)
	}
	return n
}

func refreshLibrarySize(key string, paths []string) {
	var n uint64
	for _, root := range paths {
		if root == "" {
			continue
		}
		_ = filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
			if err != nil || d.IsDir() || d.Type()&fs.ModeSymlink != 0 {
				return nil
			}
			info, err := d.Info()
			if err != nil {
				return nil
			}
			n += uint64(info.Size())
			return nil
		})
	}
	libraries.mu.Lock()
	if libraries.key == key {
		libraries.n = n
		libraries.at = time.Now()
		libraries.ready = true
	}
	libraries.busy = false
	libraries.mu.Unlock()
}
