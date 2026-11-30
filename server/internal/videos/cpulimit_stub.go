//go:build !linux

package videos

func beginCPULimit() *cpuLimit {
	return &cpuLimit{}
}

func (l *cpuLimit) Attach(int) {}
