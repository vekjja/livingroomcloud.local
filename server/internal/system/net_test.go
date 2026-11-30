package system

import (
	"testing"
	"time"
)

func TestNetRate(t *testing.T) {
	down, up := netRate(1000, 400, 3000, 1400, time.Second)
	if down < 1999 || down > 2001 || up < 999 || up > 1001 {
		t.Fatalf("rate down=%v up=%v", down, up)
	}
	if down, up = netRate(1000, 400, 1000, 400, time.Second); down != 0 || up != 0 {
		t.Fatalf("flat down=%v up=%v", down, up)
	}
	if down, up = netRate(5000, 5000, 100, 100, time.Second); down != 0 || up != 0 {
		t.Fatalf("reset down=%v up=%v", down, up)
	}
}

func TestParseProcNetDev(t *testing.T) {
	text := "Inter-|   Receive                                                |  Transmit\n" +
		" face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed\n" +
		"    lo: 10 1 0 0 0 0 0 0 10 1 0 0 0 0 0 0\n" +
		" wlan0: 5000 1 0 0 0 0 0 0 2000 1 0 0 0 0 0 0\n" +
		"  eth0: 50 1 0 0 0 0 0 0 25 1 0 0 0 0 0 0\n"
	rx, tx := parseProcNetDev(text, "wlan0")
	if rx != 5000 || tx != 2000 {
		t.Fatalf("wlan0 rx=%d tx=%d", rx, tx)
	}
	rx, tx = parseProcNetDev(text, "")
	if rx != 5050 || tx != 2025 {
		t.Fatalf("all rx=%d tx=%d", rx, tx)
	}
}

func TestParseNetstatIB(t *testing.T) {
	text := "Name       Mtu   Network       Address            Ipkts Ierrs     Ibytes    Opkts Oerrs     Obytes  Coll\n" +
		"lo0        16384 <Link#1>                        10     0       100       10     0       100     0\n" +
		"en0        1500  <Link#14>    aa:bb:cc:dd:ee:ff  20     0      8000       15     0      3000     0\n" +
		"en0        1500  en0          10.0.0.5          20     0      8000       15     0      3000     0\n" +
		"en1        1500  <Link#15>                       4     0       400        2     0       100     0\n"
	rx, tx := parseNetstatIB(text, "en0")
	if rx != 8000 || tx != 3000 {
		t.Fatalf("en0 rx=%d tx=%d", rx, tx)
	}
	rx, tx = parseNetstatIB(text, "")
	if rx != 8400 || tx != 3100 {
		t.Fatalf("all rx=%d tx=%d", rx, tx)
	}
}
