package httpapi

import "livingroom.cloud/server/internal/system"

func systemDisk(path string) (total, used, free uint64) {
	return system.DiskUsage(path)
}
