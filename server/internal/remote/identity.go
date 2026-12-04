// Package remote lets this server be reached from outside its network.
//
// A device at home cannot be reached from the internet, so it dials out to a
// relay and keeps that connection open. The relay sends requests from the
// owner's browser back down it, and this server answers them as it answers
// any other request. Nothing has to be opened on the home router.
package remote

import (
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base32"
	"encoding/base64"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
)

// proofPrefix starts the message the device signs to prove it holds its key.
// The relay's challenge follows it.
const proofPrefix = "livingroom.cloud device v1\n"

var b64 = base64.RawURLEncoding

// saved is what the device keeps between restarts.
type saved struct {
	Enabled bool `json:"enabled"`
	// Key is the seed of the device's signing key. The device is known to
	// the relay by the public half, so losing this file makes it a new
	// device that has to be linked again.
	Key string `json:"key,omitempty"`
}

func load(path string) (saved, error) {
	var s saved
	b, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return s, nil
	}
	if err != nil {
		return s, err
	}
	if len(strings.TrimSpace(string(b))) == 0 {
		return s, nil
	}
	err = json.Unmarshal(b, &s)
	return s, err
}

func (s saved) store(path string) error {
	b, err := json.MarshalIndent(s, "", "  ")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	tmp := path + ".tmp"
	// The key is in here. Nobody else on the machine should read it.
	if err := os.WriteFile(tmp, append(b, '\n'), 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

// key returns the signing key, making one the first time.
func (s *saved) key() (ed25519.PrivateKey, bool, error) {
	if s.Key != "" {
		seed, err := b64.DecodeString(s.Key)
		if err == nil && len(seed) == ed25519.SeedSize {
			return ed25519.NewKeyFromSeed(seed), false, nil
		}
	}
	seed := make([]byte, ed25519.SeedSize)
	if _, err := rand.Read(seed); err != nil {
		return nil, false, err
	}
	s.Key = b64.EncodeToString(seed)
	return ed25519.NewKeyFromSeed(seed), true, nil
}

// deviceID names the device after its public key. The relay works it out the
// same way, so a device cannot use a name it does not hold the key for. It
// is 26 characters of a-z and 2-7.
func deviceID(pub ed25519.PublicKey) string {
	sum := sha256.Sum256(pub)
	return strings.ToLower(base32.StdEncoding.WithPadding(base32.NoPadding).EncodeToString(sum[:16]))
}
