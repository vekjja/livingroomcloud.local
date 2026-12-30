package cast

import (
	"bufio"
	"bytes"
	"context"
	"encoding/xml"
	"io"
	"net"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"
)

// A TV, a speaker or a console that speaks DLNA answers a search over SSDP
// with the address of a page about itself. That page names it and says
// where it takes its commands.

const (
	rendererType  = "urn:schemas-upnp-org:device:MediaRenderer:1"
	transportType = "urn:schemas-upnp-org:service:AVTransport:1"
	renderingType = "urn:schemas-upnp-org:service:RenderingControl:1"

	// SearchPort is where the answers to a search come in. An answer goes
	// to the port the search left from, and the firewall of a provisioned
	// device lets in what is listed, so the port is a fixed one.
	SearchPort = 1901
)

var ssdpGroup = &net.UDPAddr{IP: net.IPv4(239, 255, 255, 250), Port: 1900}

var ssdpSearch = []byte("M-SEARCH * HTTP/1.1\r\n" +
	"HOST: 239.255.255.250:1900\r\n" +
	"MAN: \"ssdp:discover\"\r\n" +
	"MX: 2\r\n" +
	"ST: " + rendererType + "\r\n" +
	"\r\n")

// findRenderers searches on every network the device is on, and listens for
// `wait`.
func (h *Hub) findRenderers(ctx context.Context, wait time.Duration) []Device {
	var conns []*net.UDPConn
	for _, ifi := range multicastInterfaces() {
		ip := interfaceIP(ifi)
		conn, err := net.ListenUDP("udp4", &net.UDPAddr{IP: ip, Port: SearchPort})
		if err != nil {
			// Something else has the port. Any other does where no
			// firewall is in the way.
			conn, err = net.ListenUDP("udp4", &net.UDPAddr{IP: ip})
		}
		if err == nil {
			conns = append(conns, conn)
		}
	}
	if len(conns) == 0 {
		return nil
	}
	deadline := time.Now().Add(wait)
	// The pages that were named, by their address, with who named each.
	var mu sync.Mutex
	pages := map[string]bool{}
	var wg sync.WaitGroup
	for _, conn := range conns {
		conn := conn
		_ = conn.SetReadDeadline(deadline)
		wg.Add(1)
		go func() {
			defer wg.Done()
			buf := make([]byte, 4096)
			for {
				n, from, err := conn.ReadFromUDP(buf)
				if err != nil {
					return
				}
				if page := rendererPage(buf[:n], from.IP); page != "" {
					mu.Lock()
					pages[page] = true
					mu.Unlock()
				}
			}
		}()
	}
	for round := 0; round < 2; round++ {
		for _, conn := range conns {
			_, _ = conn.WriteToUDP(ssdpSearch, ssdpGroup)
		}
		select {
		case <-ctx.Done():
			round = 2
		case <-time.After(wait / 4):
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

	var out []Device
	seen := map[string]bool{}
	for page := range pages {
		d, ok := h.describe(ctx, page)
		if ok && !seen[d.ID] {
			seen[d.ID] = true
			out = append(out, d)
		}
	}
	return out
}

// rendererPage is the address of the page about itself that an answer to
// the search names, or "" when the answer is not one to follow. The page
// has to be on the device that answered, and that device in the home: an
// answer cannot send this server to fetch from anywhere else.
func rendererPage(packet []byte, from net.IP) string {
	resp, err := http.ReadResponse(bufio.NewReader(bytes.NewReader(packet)), nil)
	if err != nil {
		return ""
	}
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusOK || !strings.Contains(resp.Header.Get("ST"), "MediaRenderer") {
		return ""
	}
	page := strings.TrimSpace(resp.Header.Get("Location"))
	u, err := url.Parse(page)
	if err != nil || u.Scheme != "http" {
		return ""
	}
	ip := net.ParseIP(u.Hostname())
	if ip == nil || !ip.Equal(from) || !(ip.IsPrivate() || ip.IsLinkLocalUnicast()) {
		return ""
	}
	return u.String()
}

type upnpService struct {
	Type    string `xml:"serviceType"`
	Control string `xml:"controlURL"`
}

type upnpDevice struct {
	Type     string        `xml:"deviceType"`
	Name     string        `xml:"friendlyName"`
	Maker    string        `xml:"manufacturer"`
	Model    string        `xml:"modelName"`
	UDN      string        `xml:"UDN"`
	Services []upnpService `xml:"serviceList>service"`
	Devices  []upnpDevice  `xml:"deviceList>device"`
}

type upnpRoot struct {
	Base   string     `xml:"URLBase"`
	Device upnpDevice `xml:"device"`
}

// describe reads the page a device has about itself. What it says is kept,
// so a device is asked once and not at every search.
func (h *Hub) describe(ctx context.Context, page string) (Device, bool) {
	h.mu.Lock()
	known, ok := h.described[page]
	h.mu.Unlock()
	if ok {
		return known, known.ID != ""
	}
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	d, ok := fetchRenderer(ctx, page)
	if ctx.Err() == nil {
		// One that is no renderer is remembered as such.
		h.mu.Lock()
		if len(h.described) > 256 {
			h.described = map[string]Device{}
		}
		h.described[page] = d
		h.mu.Unlock()
	}
	return d, ok
}

func fetchRenderer(ctx context.Context, page string) (Device, bool) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, page, nil)
	if err != nil {
		return Device{}, false
	}
	resp, err := deviceHTTP.Do(req)
	if err != nil {
		return Device{}, false
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return Device{}, false
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 512<<10))
	if err != nil {
		return Device{}, false
	}
	return parseRenderer(body, page)
}

// parseRenderer finds the renderer in a page, which may be a device inside
// another: a Sonos speaker is one.
func parseRenderer(body []byte, page string) (Device, bool) {
	var root upnpRoot
	if err := xml.Unmarshal(body, &root); err != nil {
		return Device{}, false
	}
	at, err := url.Parse(page)
	if err != nil {
		return Device{}, false
	}
	// A base of its own is only followed on the same device.
	base := at
	if b, err := url.Parse(strings.TrimSpace(root.Base)); err == nil && b.Host != "" && b.Hostname() == at.Hostname() && b.Scheme == "http" {
		base = b
	}
	address := func(control string) string {
		u, err := base.Parse(strings.TrimSpace(control))
		if err != nil || u.Scheme != "http" || u.Hostname() != at.Hostname() {
			return ""
		}
		return u.String()
	}
	var find func(d upnpDevice, top upnpDevice) (Device, bool)
	find = func(d upnpDevice, top upnpDevice) (Device, bool) {
		out := Device{Kind: DLNA}
		for _, service := range d.Services {
			switch strings.TrimSpace(service.Type) {
			case transportType:
				out.transport = address(service.Control)
			case renderingType:
				out.rendering = address(service.Control)
			}
		}
		if out.transport != "" {
			out.Name = strings.TrimSpace(d.Name)
			if out.Name == "" {
				out.Name = strings.TrimSpace(top.Name)
			}
			out.Model = strings.TrimSpace(strings.TrimSpace(d.Maker) + " " + strings.TrimSpace(d.Model))
			id := cleanID(strings.TrimPrefix(strings.TrimSpace(d.UDN), "uuid:"))
			if id == "" {
				id = cleanID(at.Host)
			}
			out.ID = "dlna-" + id
			if out.Name == "" {
				out.Name = "A device at " + at.Hostname()
			}
			return out, true
		}
		for _, inner := range d.Devices {
			if found, ok := find(inner, top); ok {
				return found, true
			}
		}
		return Device{}, false
	}
	return find(root.Device, root.Device)
}

// deviceHTTP talks to the devices of the home network. It follows no
// redirect, which could lead out of it.
var deviceHTTP = &http.Client{
	Timeout: 10 * time.Second,
	CheckRedirect: func(*http.Request, []*http.Request) error {
		return http.ErrUseLastResponse
	},
}
