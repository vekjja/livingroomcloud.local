//go:build linux

package videos

import (
	"bytes"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

// The service cgroup is owned by root until the unit delegates the cpu
// controller. A child cgroup then enforces the cap in the kernel. Without
// that, the encode is stopped and continued so the same 80% still holds.
var errNotServiceCgroup = errors.New("not running in the livingroom service cgroup")

var encodeGroup struct {
	once sync.Once
	dir  string
	err  error
}

var limitLog sync.Once

func beginCPULimit() *cpuLimit {
	lim := &cpuLimit{done: make(chan struct{})}
	dir, err := encodeCgroupDir()
	if err == nil && dir != "" {
		lim.dir = dir
		limitLog.Do(func() {
			slog.Info("🎬 conversion CPU capped", "max", "80%", "cores", runtime.NumCPU(), "via", "cgroup")
		})
		return lim
	}
	if err != nil && !errors.Is(err, errNotServiceCgroup) {
		limitLog.Do(func() {
			slog.Warn("🎬 conversion CPU cgroup unavailable", "err", err)
			slog.Info("🎬 conversion CPU capped", "max", "80%", "cores", runtime.NumCPU(), "via", "scheduler")
		})
	}
	lim.pace = true
	return lim
}

func (l *cpuLimit) Attach(pid int) {
	if l == nil || pid <= 0 {
		return
	}
	l.pid = pid
	if l.dir != "" {
		if err := os.WriteFile(filepath.Join(l.dir, "cgroup.procs"), []byte(strconv.Itoa(pid)+"\n"), 0o644); err != nil {
			slog.Warn("🎬 could not move conversion into the CPU cap", "err", err)
			l.dir = ""
			l.pace = true
		}
	}
	if l.pace {
		go l.run()
	}
}

func encodeCgroupDir() (string, error) {
	encodeGroup.once.Do(func() {
		encodeGroup.dir, encodeGroup.err = setupEncodeCgroup()
	})
	return encodeGroup.dir, encodeGroup.err
}

func setupEncodeCgroup() (string, error) {
	base, err := livingroomCgroup()
	if err != nil {
		return "", err
	}
	controllers, err := os.ReadFile(filepath.Join(base, "cgroup.controllers"))
	if err != nil {
		return "", err
	}
	if !hasController(controllers, "cpu") {
		return "", errors.New("cpu controller is not delegated to the service")
	}
	service := filepath.Join(base, "service")
	if err := os.MkdirAll(service, 0o755); err != nil {
		return "", err
	}
	for range 5 {
		if err := moveProcs(base, service); err != nil {
			return "", err
		}
		left, readErr := os.ReadFile(filepath.Join(base, "cgroup.procs"))
		if readErr != nil {
			return "", readErr
		}
		if len(bytes.TrimSpace(left)) == 0 {
			break
		}
	}
	if err := enableCPU(base); err != nil {
		return "", err
	}
	dir := filepath.Join(base, "encode")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", err
	}
	quota := fmt.Sprintf("%d %d\n", cpuQuota(runtime.NumCPU()), cpuPeriodUS)
	if err := os.WriteFile(filepath.Join(dir, "cpu.max"), []byte(quota), 0o644); err != nil {
		return "", err
	}
	return dir, nil
}

func livingroomCgroup() (string, error) {
	data, err := os.ReadFile("/proc/self/cgroup")
	if err != nil {
		return "", err
	}
	for _, line := range strings.Split(string(data), "\n") {
		path, ok := strings.CutPrefix(line, "0::")
		if !ok || path == "" {
			continue
		}
		const marker = "/livingroom.service"
		i := strings.Index(path, marker)
		if i < 0 {
			return "", errNotServiceCgroup
		}
		return "/sys/fs/cgroup" + path[:i+len(marker)], nil
	}
	return "", errNotServiceCgroup
}

func enableCPU(base string) error {
	current, err := os.ReadFile(filepath.Join(base, "cgroup.subtree_control"))
	if err != nil {
		return err
	}
	if hasController(current, "cpu") {
		return nil
	}
	return os.WriteFile(filepath.Join(base, "cgroup.subtree_control"), []byte("+cpu\n"), 0o644)
}

func hasController(data []byte, name string) bool {
	for _, field := range bytes.Fields(data) {
		if string(field) == name {
			return true
		}
	}
	return false
}

func moveProcs(from, to string) error {
	data, err := os.ReadFile(filepath.Join(from, "cgroup.procs"))
	if err != nil {
		return err
	}
	var first error
	for _, field := range bytes.Fields(data) {
		err := os.WriteFile(filepath.Join(to, "cgroup.procs"), append(append([]byte{}, field...), '\n'), 0o644)
		if err == nil || errors.Is(err, syscall.ESRCH) {
			continue
		}
		if first == nil {
			first = err
		}
	}
	return first
}

func (l *cpuLimit) run() {
	window := 100 * time.Millisecond
	cores := runtime.NumCPU()
	var debt time.Duration
	lastCPU, err := processCPU(l.pid)
	if err != nil {
		return
	}
	lastWall := time.Now()
	limitLog.Do(func() {
		slog.Info("🎬 conversion CPU capped", "max", "80%", "cores", cores, "via", "scheduler")
	})
	ticker := time.NewTicker(window)
	defer ticker.Stop()
	for {
		select {
		case <-l.done:
			l.contIfStopped()
			return
		case now := <-ticker.C:
			if !stillEncoder(l.pid) {
				return
			}
			l.mu.Lock()
			held := l.held
			l.mu.Unlock()
			cpu, err := processCPU(l.pid)
			if err != nil {
				if errors.Is(err, os.ErrNotExist) {
					return
				}
				continue
			}
			if held {
				lastCPU = cpu
				lastWall = now
				continue
			}
			used := cpu - lastCPU
			wall := now.Sub(lastWall)
			lastCPU = cpu
			lastWall = now
			if used < 0 || wall <= 0 {
				continue
			}
			stop := stopFor(used, wall, cores) + debt
			debt = 0
			if stop < time.Millisecond {
				debt = stop
				continue
			}
			if stop > time.Second {
				stop = time.Second
			}
			l.pauseFor(stop)
			if cpu, err := processCPU(l.pid); err == nil {
				lastCPU = cpu
				lastWall = time.Now()
			}
		}
	}
}

func (l *cpuLimit) pauseFor(d time.Duration) {
	l.mu.Lock()
	if l.held || !stillEncoder(l.pid) {
		l.mu.Unlock()
		return
	}
	l.stopped = true
	_ = syscall.Kill(l.pid, syscall.SIGSTOP)
	l.mu.Unlock()

	timer := time.NewTimer(d)
	select {
	case <-l.done:
		timer.Stop()
	case <-timer.C:
	}
	l.contIfStopped()
}

func (l *cpuLimit) contIfStopped() {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.held || !l.stopped {
		return
	}
	l.stopped = false
	if !stillEncoder(l.pid) {
		return
	}
	_ = syscall.Kill(l.pid, syscall.SIGCONT)
}

func stillEncoder(pid int) bool {
	data, err := os.ReadFile(fmt.Sprintf("/proc/%d/comm", pid))
	if err != nil {
		return false
	}
	return strings.TrimSpace(string(data)) == "ffmpeg"
}

func processCPU(pid int) (time.Duration, error) {
	tasks, err := os.ReadDir(fmt.Sprintf("/proc/%d/task", pid))
	if err != nil {
		return 0, err
	}
	var ticks int64
	for _, task := range tasks {
		n, err := taskCPU(fmt.Sprintf("/proc/%d/task/%s/stat", pid, task.Name()))
		if err != nil {
			continue
		}
		ticks += n
	}
	if ticks == 0 && len(tasks) == 0 {
		return 0, os.ErrNotExist
	}
	// USER_HZ is 100 on every architecture this service runs on.
	return time.Duration(ticks) * time.Second / 100, nil
}

func taskCPU(path string) (int64, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return 0, err
	}
	i := bytes.LastIndexByte(data, ')')
	if i < 0 || i+2 >= len(data) {
		return 0, errors.New("bad stat")
	}
	fields := bytes.Fields(data[i+2:])
	if len(fields) < 13 {
		return 0, errors.New("short stat")
	}
	utime, err := strconv.ParseInt(string(fields[11]), 10, 64)
	if err != nil {
		return 0, err
	}
	stime, err := strconv.ParseInt(string(fields[12]), 10, 64)
	if err != nil {
		return 0, err
	}
	return utime + stime, nil
}
