package system

import "testing"

func TestCPUPercent(t *testing.T) {
	if got := cpuPercent(100, 200, 150, 300); got < 49 || got > 51 {
		t.Fatalf("half busy = %v", got)
	}
	if got := cpuPercent(100, 200, 50, 300); got < 99 {
		t.Fatalf("idle went backwards = %v", got)
	}
	if got := cpuPercent(100, 200, 100, 200); got != 0 {
		t.Fatalf("no change = %v", got)
	}
}

func TestParseMeminfo(t *testing.T) {
	text := "MemTotal:        8255696 kB\nMemFree:          157392 kB\nMemAvailable:    6712460 kB\nBuffers:          234104 kB\nCached:          6045000 kB\nMemTotal:              1 kB\n"
	total, available := parseMeminfo(text)
	if total != 8255696*1024 || available != 6712460*1024 {
		t.Fatalf("total %d available %d", total, available)
	}
	// An old kernel has no MemAvailable line.
	if total, available := parseMeminfo("MemTotal: 100 kB\nMemFree: 40 kB\n"); total != 100*1024 || available != 0 {
		t.Fatalf("without MemAvailable: %d %d", total, available)
	}
	if total, available := parseMeminfo("garbage\nMemTotal: x kB\n"); total != 0 || available != 0 {
		t.Fatalf("garbage: %d %d", total, available)
	}
}

// Two dashboards asking at the same moment used to take a reading each, and
// the second measured the processor against the first, a moment earlier.
func TestSnapshotsTakenTogetherShareOneReading(t *testing.T) {
	var h Host
	first := h.Collect()
	if first.Hostname == "" {
		t.Skip("this machine has no hostname")
	}
	done := make(chan Snapshot, 8)
	for i := 0; i < 8; i++ {
		go func() { done <- h.Collect() }()
	}
	for i := 0; i < 8; i++ {
		got := <-done
		if got.Uptime != first.Uptime && got.Uptime != first.Uptime+1 {
			t.Fatalf("uptime %d, the first reading said %d", got.Uptime, first.Uptime)
		}
		if got.CPUPercent != first.CPUPercent || got.NetDown != first.NetDown {
			t.Fatalf("a reading taken at the same moment differs: %v and %v", got.CPUPercent, first.CPUPercent)
		}
	}
}
