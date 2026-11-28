//go:build !darwin && !linux

package system

func collectMounts() []rawMount { return nil }
