package httpapi

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/exec"
	"strings"
	"time"
	"unicode/utf8"

	"livingroom.cloud/server/internal/config"
	"livingroom.cloud/server/internal/remote"
	"livingroom.cloud/server/internal/system"
)

// The device's name is what it is called in the dashboard and on
// livingroom.cloud, such as "Someone's New Cloud". Its network name is made
// from that, someones-new-cloud: the machine's host name, its name at home as
// someones-new-cloud.local, and its address under livingroom.cloud. No two
// devices on livingroom.cloud go by one network name, so the name is checked
// there as remote access is turned on, and can only change while it is off.

func (s *Server) deviceName() string {
	return s.Config.Text("deviceName")
}

// deviceLabel is the network name made from the device's name.
func (s *Server) deviceLabel() string {
	return system.NetName(s.deviceName())
}

// A device's name fits beside the logo on a phone, and in what the relay keeps
// of it, which is 80 bytes.
const (
	mostNameLetters = 40
	mostNameBytes   = 80
)

// cleanDeviceName is a name the device may be given, on one line and without
// spaces around it. It answers with why not, in words for the dashboard.
func cleanDeviceName(value any) (string, error) {
	name, _ := value.(string)
	name = strings.Join(strings.Fields(name), " ")
	switch {
	case name == "":
		return "", errors.New("Give the device a name")
	case utf8.RuneCountInString(name) > mostNameLetters || len(name) > mostNameBytes:
		return "", errors.New("That name is a bit long. Keep it under 40 letters")
	}
	return name, nil
}

// errRenameWhileRemote is why the name cannot change while remote access is
// on: the new one would not have been checked with livingroom.cloud.
var errRenameWhileRemote = errors.New("Turn remote access off to rename the device. The new name is checked with livingroom.cloud when you turn it back on")

// nameIsFree asks livingroom.cloud whether the device may go by its network
// name, before remote access is turned on, and answers the request when it
// may not. A relay that cannot be asked is no reason to stay off: the name is
// checked again when the device is added to an account.
func (s *Server) nameIsFree(w http.ResponseWriter, r *http.Request) bool {
	ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
	defer cancel()
	err := s.Remote.CheckName(ctx, s.deviceLabel(), s.deviceName())
	if errors.Is(err, remote.ErrNameTaken) {
		writeJSON(w, http.StatusConflict, map[string]string{"error": fmt.Sprintf(
			"Another Living Room Cloud on livingroom.cloud already goes by %s. Give yours a name of its own at the top of Settings, then turn remote access on.",
			s.deviceName())})
		return false
	}
	if err != nil {
		slog.Warn("🌍 could not check the name with the relay", "name", s.deviceLabel(), "err", err)
	}
	return true
}

// followName gives the machine the network name made from the device's name,
// as its host name, which Avahi also answers to as <name>.local. A machine
// that cannot be named, such as a computer the server is tried on, keeps its
// own.
func (s *Server) followName(ctx context.Context) {
	label := s.deviceLabel()
	if host, _ := os.Hostname(); s.NameMachine == nil || host == label {
		return
	}
	if err := s.NameMachine(ctx, label); err != nil {
		slog.Warn("🏷️ could not rename the machine", "name", label, "err", err)
		return
	}
	slog.Info("🏷️ the machine is renamed", "name", label)
}

// catchUpName gives the machine the network name of a name given before it
// could be renamed: on a device renamed before the unit that names it was
// installed, the system upgrade that installs it starts the server again, and
// this runs then. A device that keeps the name it came with keeps its host
// name too.
func (s *Server) catchUpName(ctx context.Context) {
	if s.deviceName() == config.DefaultName {
		return
	}
	if _, err := os.Stat(unitFolder + hostnameUnit); err != nil {
		return
	}
	s.followName(ctx)
}

// hostnameUnit names the machine. The server runs without root, so it starts
// this root-owned unit with the network name after the "@". PolicyKit lets it
// start the unit with a network name there, and nothing else.
const hostnameUnit = "livingroom-hostname@.service"

func nameMachine(ctx context.Context, label string) error {
	if _, err := os.Stat(unitFolder + hostnameUnit); err != nil {
		return errors.New("naming the machine is not set up on this machine")
	}
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	unit := "livingroom-hostname@" + label + ".service"
	if out, err := exec.CommandContext(ctx, "systemctl", "--no-ask-password", "start", unit).CombinedOutput(); err != nil {
		return fmt.Errorf("%w: %s", err, strings.TrimSpace(string(out)))
	}
	return nil
}
