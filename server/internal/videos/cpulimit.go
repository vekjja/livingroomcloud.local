package videos

import (
	"sync"
	"time"
)

// A conversion may use at most this much of the machine's CPU.
// 80% of 4 cores is 3.2 cores, not 80% of a single core.
const cpuLimitPercent = 80

// cpuPeriodUS is the cgroup v2 cpu.max accounting window.
const cpuPeriodUS = 100000

// cpuQuota is the cgroup cpu.max allowance for every core on the machine.
// The result is microseconds of CPU time per cpuPeriodUS of wall time.
func cpuQuota(cores int) int {
	if cores < 1 {
		cores = 1
	}
	quota := cpuPeriodUS * cores * cpuLimitPercent / 100
	if quota < 1000 {
		quota = 1000
	}
	return quota
}

// stopFor is how long an encode has to sit idle so used CPU time over wall
// lands on cpuLimitPercent of cores. used is the sum of time on every core.
func stopFor(used, wall time.Duration, cores int) time.Duration {
	if cores < 1 || used <= 0 || wall <= 0 {
		return 0
	}
	need := time.Duration(int64(used) * 100 / int64(cpuLimitPercent*cores))
	if need <= wall {
		return 0
	}
	return need - wall
}

// cpuLimit keeps one ffmpeg process at or under the conversion cap.
// A nil limit is a no-op so tests can pause a process that has no cap.
type cpuLimit struct {
	pid     int
	done    chan struct{}
	once    sync.Once
	mu      sync.Mutex
	held    bool
	stopped bool
	pace    bool
	dir     string
}

// Hold tells the cap not to continue the process. Call it before SIGSTOP.
func (l *cpuLimit) Hold() {
	if l == nil {
		return
	}
	l.mu.Lock()
	l.held = true
	l.mu.Unlock()
}

// Release lets the cap run again. Call it around SIGCONT.
func (l *cpuLimit) Release() {
	if l == nil {
		return
	}
	l.mu.Lock()
	l.held = false
	l.stopped = false
	l.mu.Unlock()
}

// Close stops the cap. A process it had paused for the quota is continued
// unless the caller still holds it for a user pause.
func (l *cpuLimit) Close() {
	if l == nil || l.done == nil {
		return
	}
	l.once.Do(func() { close(l.done) })
}
