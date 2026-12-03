package update

import (
	"archive/tar"
	"bufio"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"path/filepath"
	"strings"
)

// Names inside a release bundle.
const (
	bundleServer    = "livingroom"
	bundleDashboard = "dashboard"
	// maxUnpacked stops a bad archive from filling the disk.
	maxUnpacked = 1 << 30
)

// download saves an asset to dest and returns its SHA-256.
func (m *Manager) download(ctx context.Context, asset *Asset, dest string) (string, error) {
	body, size, err := m.Source.Download(ctx, asset)
	if err != nil {
		return "", err
	}
	defer body.Close()
	f, err := os.Create(dest)
	if err != nil {
		return "", err
	}
	defer f.Close()
	hash := sha256.New()
	buf := make([]byte, 64<<10)
	var done int64
	for {
		n, readErr := body.Read(buf)
		if n > 0 {
			if _, err := f.Write(buf[:n]); err != nil {
				return "", err
			}
			hash.Write(buf[:n])
			done += int64(n)
			if size > 0 {
				m.setPhase(PhaseDownloading, min(1, float64(done)/float64(size)))
			}
		}
		if readErr == io.EOF {
			break
		}
		if readErr != nil {
			return "", readErr
		}
	}
	if size > 0 && done != size {
		return "", fmt.Errorf("got %d of %d bytes", done, size)
	}
	if err := f.Close(); err != nil {
		return "", err
	}
	return hex.EncodeToString(hash.Sum(nil)), nil
}

// expectedSum reads the bundle's line from the release's SHA256SUMS.
func (m *Manager) expectedSum(ctx context.Context, rel Release) (string, error) {
	body, _, err := m.Source.Download(ctx, rel.Sums)
	if err != nil {
		return "", fmt.Errorf("could not fetch the checksums: %w", err)
	}
	defer body.Close()
	scanner := bufio.NewScanner(io.LimitReader(body, 1<<20))
	for scanner.Scan() {
		fields := strings.Fields(scanner.Text())
		// sha256sum writes "<hash>  <name>", with "*" before a binary name.
		if len(fields) == 2 && strings.TrimPrefix(fields[1], "*") == rel.Bundle.Name {
			return fields[0], nil
		}
	}
	if err := scanner.Err(); err != nil {
		return "", fmt.Errorf("could not read the checksums: %w", err)
	}
	return "", fmt.Errorf("the release lists no checksum for %s", rel.Bundle.Name)
}

// unpack writes the bundle's server to exeDest and its dashboard to
// dashDest. Anything else in the archive is an error, so a bundle cannot
// write outside those two places.
func unpack(bundle, exeDest, dashDest string) error {
	f, err := os.Open(bundle)
	if err != nil {
		return err
	}
	defer f.Close()
	zr, err := gzip.NewReader(f)
	if err != nil {
		return err
	}
	defer zr.Close()
	if err := os.RemoveAll(dashDest); err != nil {
		return err
	}
	if err := os.MkdirAll(dashDest, 0o755); err != nil {
		return err
	}
	var written int64
	var haveServer bool
	tr := tar.NewReader(zr)
	for {
		hdr, err := tr.Next()
		if err == io.EOF {
			break
		}
		if err != nil {
			return err
		}
		name := path.Clean(strings.TrimPrefix(hdr.Name, "./"))
		var dest string
		var mode os.FileMode = 0o644
		switch {
		case name == "." || name == bundleDashboard:
			continue
		case name == bundleServer:
			dest, mode, haveServer = exeDest, 0o755, true
		case strings.HasPrefix(name, bundleDashboard+"/"):
			rel := strings.TrimPrefix(name, bundleDashboard+"/")
			if !filepath.IsLocal(filepath.FromSlash(rel)) {
				return fmt.Errorf("unsafe path %q", hdr.Name)
			}
			dest = filepath.Join(dashDest, filepath.FromSlash(rel))
		default:
			return fmt.Errorf("unexpected file %q", hdr.Name)
		}
		switch hdr.Typeflag {
		case tar.TypeDir:
			if dest == exeDest {
				return fmt.Errorf("%q is a folder", hdr.Name)
			}
			if err := os.MkdirAll(dest, 0o755); err != nil {
				return err
			}
		case tar.TypeReg:
			written += hdr.Size
			if written > maxUnpacked {
				return errors.New("the bundle is too large")
			}
			if err := writeFile(dest, tr, mode); err != nil {
				return err
			}
		default:
			return fmt.Errorf("%q is not a plain file", hdr.Name)
		}
	}
	if !haveServer {
		return errors.New("the bundle has no server")
	}
	if _, err := os.Stat(filepath.Join(dashDest, "index.html")); err != nil {
		return errors.New("the bundle has no dashboard")
	}
	return nil
}

func writeFile(dest string, r io.Reader, mode os.FileMode) error {
	if err := os.MkdirAll(filepath.Dir(dest), 0o755); err != nil {
		return err
	}
	f, err := os.OpenFile(dest, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, mode)
	if err != nil {
		return err
	}
	if _, err := io.Copy(f, r); err != nil {
		f.Close()
		return err
	}
	return f.Close()
}
