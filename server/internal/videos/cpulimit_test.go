package videos

import (
	"testing"
	"time"
)

func TestCPUQuotaIsEightyPercentOfEveryCore(t *testing.T) {
	if cpuQuota(4) != 320000 {
		t.Fatalf("4 cores = %d, want 320000 (3.2 cores)", cpuQuota(4))
	}
	if cpuQuota(1) != 80000 {
		t.Fatalf("1 core = %d, want 80000", cpuQuota(1))
	}
	for _, cores := range []int{0, 1, 2, 3, 4, 8, 16} {
		quota := cpuQuota(cores)
		n := cores
		if n < 1 {
			n = 1
		}
		share := float64(quota) / float64(cpuPeriodUS) / float64(n)
		if share > 0.8 || share < 0.79 {
			t.Fatalf("cores %d quota %d is %v of the machine", cores, quota, share)
		}
	}
}

func TestStopForLandsOnEightyPercent(t *testing.T) {
	cores := 4
	wall := 100 * time.Millisecond
	used := 400 * time.Millisecond
	stop := stopFor(used, wall, cores)
	share := float64(used) / (float64(cores) * float64(wall+stop))
	if share > 0.8+0.001 {
		t.Fatalf("full machine stayed at %v after stopping %v", share, stop)
	}
	if stopFor(320*time.Millisecond, wall, cores) != 0 {
		t.Fatal("exactly 80% of 4 cores should not be paused")
	}
	if stopFor(100*time.Millisecond, wall, cores) != 0 {
		t.Fatal("a light encode should not be paused")
	}
}
