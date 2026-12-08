package update

import (
	"context"
	"os"
	"os/exec"
	"strings"
	"sync"
	"time"
)

// job is work only root can do, which the server may ask for: a package
// upgrade or a system upgrade. The server runs without root, so it asks
// systemd to start a root-owned unit that provisioning installs, and
// PolicyKit allows this account to start those units and no others. The unit
// reports how far along it is in a file.
type job struct {
	// StatusFile has a line for each step of the last run, and LogFile all
	// that was printed on the way.
	StatusFile string
	LogFile    string
	// Systemctl runs systemctl. Tests replace it.
	Systemctl func(ctx context.Context, args ...string) (string, error)

	mu        sync.Mutex
	startedAt time.Time
	// askedAt and wasActive are the last answer from systemd about the
	// unit. While a job runs the dashboard asks for the status every second,
	// and the job can be quiet for a long time; without these each of those
	// questions would start a systemctl of its own.
	askedAt   time.Time
	wasActive bool
}

const (
	// activeFor is how long an answer from systemd about a unit is kept.
	activeFor = 3 * time.Second
	// startsWithin is how long a job may take from being accepted by systemd
	// to its first word.
	startsWithin = 15 * time.Second
	// quietFor is how long a job may be quiet before systemd is asked
	// whether it is still there.
	quietFor = 20 * time.Second
	// grain is more than the clock that Linux stamps files with lags behind.
	// A file written right after a moment can carry a time from before it.
	grain = 100 * time.Millisecond
)

func systemctl(ctx context.Context, args ...string) (string, error) {
	out, err := exec.CommandContext(ctx, "systemctl", args...).CombinedOutput()
	return strings.TrimSpace(string(out)), err
}

// begin asks systemd to start the unit. It returns as soon as systemd has
// accepted that, or with what it said when it did not.
func (j *job) begin(ctx context.Context, unit string) (string, error) {
	started := time.Now()
	if out, err := j.Systemctl(ctx, "--no-ask-password", "--no-block", "start", unit); err != nil {
		return out, err
	}
	j.mu.Lock()
	j.startedAt = started
	j.askedAt = time.Time{}
	j.mu.Unlock()
	return "", nil
}

// report is what the last run wrote to the status file, and when it last
// wrote there. starting is true when systemd has accepted a new run that has
// not cleared the file yet: what is in it is an old result. With no run since
// the machine started there is no file, and at is zero.
func (j *job) report() (text string, at time.Time, starting bool) {
	j.mu.Lock()
	started := j.startedAt
	j.mu.Unlock()
	b, err := os.ReadFile(j.StatusFile)
	if err == nil {
		if info, statErr := os.Stat(j.StatusFile); statErr == nil {
			at = info.ModTime()
		}
	}
	if !started.IsZero() && time.Since(started) < startsWithin && (len(b) == 0 || at.Before(started.Add(-grain))) {
		return "", at, true
	}
	return string(b), at, false
}

// gone reports whether a run that last wrote at the given time, and did not
// write that it was done, is no longer there: it was killed before it could.
func (j *job) gone(unit string, at time.Time) bool {
	return time.Since(at) > quietFor && !j.active(unit)
}

// active asks systemd whether the unit is at work. The name may have a "*".
func (j *job) active(unit string) bool {
	j.mu.Lock()
	if !j.askedAt.IsZero() && time.Since(j.askedAt) < activeFor {
		active := j.wasActive
		j.mu.Unlock()
		return active
	}
	j.mu.Unlock()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	out, _ := j.Systemctl(ctx, "is-active", unit)
	active := false
	for _, state := range strings.Fields(out) {
		active = active || state == "activating" || state == "active"
	}
	j.mu.Lock()
	j.askedAt, j.wasActive = time.Now(), active
	j.mu.Unlock()
	return active
}

// lastWords is the last line of the log, which is usually the reason a run
// failed. It is empty when there is none.
func (j *job) lastWords() string {
	b, err := os.ReadFile(j.LogFile)
	if err != nil {
		return ""
	}
	lines := strings.Split(strings.TrimSpace(string(b)), "\n")
	return clip(strings.TrimSpace(lines[len(lines)-1]), 300)
}
