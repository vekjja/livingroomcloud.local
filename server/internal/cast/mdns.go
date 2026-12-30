package cast

import (
	"context"
	"encoding/binary"
	"errors"
	"net"
	"strconv"
	"strings"
	"sync"
	"time"
)

// A Chromecast says it is there over mDNS, as the service _googlecast._tcp.
//
// The question goes out from port 5353 and the answers come back to the
// group, which is what the firewall lets in. A question from any other port
// is answered to that port alone, and the firewall of a provisioned device
// turns that answer away.

const castService = "_googlecast._tcp.local"

var mdnsGroup = &net.UDPAddr{IP: net.IPv4(224, 0, 0, 251), Port: 5353}

const (
	dnsA   = 1
	dnsPTR = 12
	dnsTXT = 16
	dnsSRV = 33
)

type srvRecord struct {
	target string
	port   int
}

// mdnsAnswers is what was heard, by the name each record is for.
type mdnsAnswers struct {
	mu   sync.Mutex
	ptr  map[string]bool
	srv  map[string]srvRecord
	txt  map[string]map[string]string
	addr map[string]net.IP
}

func newAnswers() *mdnsAnswers {
	return &mdnsAnswers{ptr: map[string]bool{}, srv: map[string]srvRecord{}, txt: map[string]map[string]string{}, addr: map[string]net.IP{}}
}

// multicastInterfaces is the networks the device is on that a question can
// be asked on.
func multicastInterfaces() []net.Interface {
	all, err := net.Interfaces()
	if err != nil {
		return nil
	}
	var out []net.Interface
	for _, ifi := range all {
		if ifi.Flags&net.FlagUp == 0 || ifi.Flags&net.FlagMulticast == 0 || ifi.Flags&(net.FlagLoopback|net.FlagPointToPoint) != 0 {
			continue
		}
		if interfaceIP(ifi) != nil {
			out = append(out, ifi)
		}
	}
	return out
}

// interfaceIP is the IPv4 address of ifi, or nil when it has none.
func interfaceIP(ifi net.Interface) net.IP {
	addrs, err := ifi.Addrs()
	if err != nil {
		return nil
	}
	for _, addr := range addrs {
		if ipnet, ok := addr.(*net.IPNet); ok {
			if ip4 := ipnet.IP.To4(); ip4 != nil && !ip4.IsLinkLocalUnicast() {
				return ip4
			}
		}
	}
	return nil
}

// findChromecasts asks who is there and listens for `wait`.
func findChromecasts(ctx context.Context, wait time.Duration) []Device {
	var conns []*net.UDPConn
	for _, ifi := range multicastInterfaces() {
		ifi := ifi
		if conn, err := net.ListenMulticastUDP("udp4", &ifi, mdnsGroup); err == nil {
			conns = append(conns, conn)
		}
	}
	if len(conns) == 0 {
		if conn, err := net.ListenMulticastUDP("udp4", nil, mdnsGroup); err == nil {
			conns = append(conns, conn)
		}
	}
	if len(conns) == 0 {
		return nil
	}
	deadline := time.Now().Add(wait)
	heard := newAnswers()
	var wg sync.WaitGroup
	for _, conn := range conns {
		conn := conn
		_ = conn.SetReadDeadline(deadline)
		wg.Add(1)
		go func() {
			defer wg.Done()
			buf := make([]byte, 9000)
			for {
				n, _, err := conn.ReadFromUDP(buf)
				if err != nil {
					return
				}
				heard.read(buf[:n])
			}
		}()
	}
	ask := func(questions ...dnsQuestion) {
		if len(questions) == 0 {
			return
		}
		msg := dnsQuery(questions)
		for _, conn := range conns {
			_, _ = conn.WriteToUDP(msg, mdnsGroup)
		}
	}
	// Asked more than once, as a question over Wi-Fi is lost now and then.
	// From the second time on, whatever an answer left out is asked for too.
	every := wait / 4
	for round := 0; round < 3; round++ {
		ask(append([]dnsQuestion{{castService, dnsPTR}}, heard.missing()...)...)
		select {
		case <-ctx.Done():
			round = 3
		case <-time.After(every):
		}
	}
	select {
	case <-ctx.Done():
	case <-time.After(time.Until(deadline)):
	}
	for _, conn := range conns {
		_ = conn.Close()
	}
	wg.Wait()
	return heard.devices()
}

type dnsQuestion struct {
	name string
	kind uint16
}

// dnsQuery is a question for the group.
func dnsQuery(questions []dnsQuestion) []byte {
	msg := make([]byte, 12, 128)
	binary.BigEndian.PutUint16(msg[4:], uint16(len(questions)))
	for _, q := range questions {
		for _, label := range strings.Split(strings.TrimSuffix(q.name, "."), ".") {
			if len(label) == 0 || len(label) > 63 {
				continue
			}
			msg = append(msg, byte(len(label)))
			msg = append(msg, label...)
		}
		msg = append(msg, 0)
		msg = binary.BigEndian.AppendUint16(msg, q.kind)
		msg = binary.BigEndian.AppendUint16(msg, 1)
	}
	return msg
}

var errDNS = errors.New("not a DNS message")

// dnsName reads the name at off. It answers with the name in lower case, as
// names are compared without regard to case, and where what follows it is.
func dnsName(msg []byte, off int) (string, int, error) {
	var labels []string
	next := -1
	for hops := 0; ; hops++ {
		if off >= len(msg) || hops > 64 {
			return "", 0, errDNS
		}
		size := int(msg[off])
		switch {
		case size == 0:
			if next < 0 {
				next = off + 1
			}
			return strings.ToLower(strings.Join(labels, ".")), next, nil
		case size&0xC0 == 0xC0:
			// The rest of the name is elsewhere in the message.
			if off+1 >= len(msg) {
				return "", 0, errDNS
			}
			if next < 0 {
				next = off + 2
			}
			off = int(binary.BigEndian.Uint16(msg[off:]) & 0x3FFF)
		case size&0xC0 != 0:
			return "", 0, errDNS
		default:
			if off+1+size > len(msg) {
				return "", 0, errDNS
			}
			labels = append(labels, string(msg[off+1:off+1+size]))
			off += 1 + size
		}
	}
}

// read takes the records out of one answer.
func (a *mdnsAnswers) read(msg []byte) {
	// Only answers: the questions of others are not for this.
	if len(msg) < 12 || msg[2]&0x80 == 0 {
		return
	}
	questions := int(binary.BigEndian.Uint16(msg[4:]))
	records := int(binary.BigEndian.Uint16(msg[6:])) + int(binary.BigEndian.Uint16(msg[8:])) + int(binary.BigEndian.Uint16(msg[10:]))
	off := 12
	for i := 0; i < questions; i++ {
		_, next, err := dnsName(msg, off)
		if err != nil || next+4 > len(msg) {
			return
		}
		off = next + 4
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	for i := 0; i < records; i++ {
		name, next, err := dnsName(msg, off)
		if err != nil || next+10 > len(msg) {
			return
		}
		kind := binary.BigEndian.Uint16(msg[next:])
		size := int(binary.BigEndian.Uint16(msg[next+8:]))
		data := next + 10
		if data+size > len(msg) {
			return
		}
		off = data + size
		switch kind {
		case dnsPTR:
			if name != castService {
				continue
			}
			if target, _, err := dnsName(msg, data); err == nil {
				a.ptr[target] = true
			}
		case dnsSRV:
			if size < 7 {
				continue
			}
			if target, _, err := dnsName(msg, data+6); err == nil {
				a.srv[name] = srvRecord{target: target, port: int(binary.BigEndian.Uint16(msg[data+4:]))}
			}
		case dnsTXT:
			pairs := map[string]string{}
			for at := data; at < data+size; {
				n := int(msg[at])
				at++
				if at+n > data+size {
					break
				}
				if key, value, ok := strings.Cut(string(msg[at:at+n]), "="); ok {
					pairs[strings.ToLower(key)] = value
				}
				at += n
			}
			a.txt[name] = pairs
		case dnsA:
			if size == 4 {
				a.addr[name] = net.IPv4(msg[data], msg[data+1], msg[data+2], msg[data+3])
			}
		}
	}
}

// missing is the questions for what the answers so far left out.
func (a *mdnsAnswers) missing() []dnsQuestion {
	a.mu.Lock()
	defer a.mu.Unlock()
	var out []dnsQuestion
	for name := range a.ptr {
		srv, known := a.srv[name]
		if !known {
			out = append(out, dnsQuestion{name, dnsSRV})
		} else if _, known := a.addr[srv.target]; !known {
			out = append(out, dnsQuestion{srv.target, dnsA})
		}
		if _, known := a.txt[name]; !known {
			out = append(out, dnsQuestion{name, dnsTXT})
		}
		// A question that is too long is not sent whole.
		if len(out) >= 12 {
			break
		}
	}
	return out
}

func (a *mdnsAnswers) devices() []Device {
	a.mu.Lock()
	defer a.mu.Unlock()
	var out []Device
	for name := range a.ptr {
		srv, known := a.srv[name]
		ip := a.addr[srv.target]
		if !known || ip == nil || srv.port <= 0 {
			continue
		}
		// The address is one of the home network. Nothing is sent to an
		// address out on the internet because an answer named one.
		if !ip.IsPrivate() && !ip.IsLinkLocalUnicast() {
			continue
		}
		txt := a.txt[name]
		id := txt["id"]
		if id == "" {
			id = name
		}
		label := strings.TrimSpace(txt["fn"])
		if label == "" {
			label = strings.TrimSuffix(name, "."+castService)
		}
		// "ca" is what the device can do, as bits. The first is a picture.
		// One that does not say is taken to have a screen.
		can, err := strconv.Atoi(txt["ca"])
		out = append(out, Device{
			ID:        "cc-" + cleanID(id),
			Name:      label,
			Kind:      Chromecast,
			Model:     strings.TrimSpace(txt["md"]),
			SoundOnly: err == nil && can&1 == 0,
			addr:      net.JoinHostPort(ip.String(), strconv.Itoa(srv.port)),
		})
	}
	return out
}

// cleanID keeps what is safe in an id that goes through the dashboard.
func cleanID(id string) string {
	var b strings.Builder
	for _, r := range id {
		switch {
		case r >= 'a' && r <= 'z', r >= 'A' && r <= 'Z', r >= '0' && r <= '9', r == '-', r == '_':
			b.WriteRune(r)
		}
		if b.Len() >= 64 {
			break
		}
	}
	return b.String()
}
