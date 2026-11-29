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
