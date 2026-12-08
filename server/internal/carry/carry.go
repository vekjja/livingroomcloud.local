// Package carry moves files to another disk without ever being the reason
// one is lost.
//
// A file is first copied beside its new place under a hidden name. Once all
// that belong together are there in full, they get their real names, and only
// then are the old ones deleted. A drive that is pulled out, or a device that
// is switched off, leaves the old files as they were.
package carry

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"time"
)

// suffix ends the name a file has while it is copied.
const suffix = ".moving"

// This much is written before the disk is asked to have all of it. A slow
// drive would otherwise be handed more than the smallest Pi has memory for,
// and the progress would say it was done long before it is.
const atATime = 16 << 20

// Problem is a refusal worded for the person who asked.
type Problem string

func (p Problem) Error() string { return string(p) }

// What can go wrong that somebody can do something about.
const (
	ErrTaken   = Problem("The drive already has a file with that name")
	ErrFull    = Problem("The drive is full")
	ErrTooBig  = Problem("The drive can't hold a file that big. It has to be formatted as exFAT")
	ErrGone    = Problem("The drive was unplugged")
	ErrChanged = Problem("It was changed while it was being moved")
)

// underWay is the hidden files that are being written now.
var underWay sync.Map

// Leftover reports whether path is a hidden file of a move that ended
// half-way. It can be deleted.
func Leftover(path string) bool {
	name := filepath.Base(path)
	if !strings.HasPrefix(name, ".") || !strings.HasSuffix(name, suffix) {
		return false
	}
	_, busy := underWay.Load(path)
	return !busy
}

type piece struct {
	from, hidden, to string
	size             int64
	changed          time.Time
	// had says the file was there already, from a move that was cut short
	// just before the old one was deleted.
	had bool
	// stays says others use the old file too, so it is not deleted.
	stays bool
}

// Load is files that move together to one drive.
type Load struct {
	// mount is where the drive is, and disk which one it is.
	mount  string
	disk   uint64
	pieces []piece
	placed int
	// made is the folders that were made for them.
	made []string
}

// To starts a load for the drive that is mounted at mount.
func To(mount string) (*Load, error) {
	disk, err := diskOf(mount)
	if err != nil {
		return nil, ErrGone
	}
	return &Load{mount: mount, disk: disk}, nil
}

func diskOf(path string) (uint64, error) {
	var st syscall.Stat_t
	if err := syscall.Stat(path, &st); err != nil {
		return 0, err
	}
	return uint64(st.Dev), nil
}

// there reports whether dir is still on the drive. Where a drive was mounted
// there can be a plain folder once it has been pulled out, which is on the
// very disk the files are to leave.
func (l *Load) there(dir string) bool {
	disk, err := diskOf(dir)
	return err == nil && disk == l.disk
}

// folder makes dir and the folders above it, and notes which it made.
func (l *Load) folder(dir string) error {
	var missing []string
	for at := dir; at != filepath.Dir(at); at = filepath.Dir(at) {
		if _, err := os.Stat(at); err == nil {
			break
		}
		missing = append(missing, at)
	}
	if !l.there(l.mount) {
		return ErrGone
	}
	err := os.MkdirAll(dir, 0o755)
	l.made = append(missing, l.made...)
	if err == nil && !l.there(dir) {
		err = ErrGone
	}
	return err
}

// Copy copies one more file. copied is told of each part of it that is on the
// other disk, and may be nil.
func (l *Load) Copy(ctx context.Context, from, to string, copied func(int64)) error {
	in, err := os.Open(from)
	if err != nil {
		return err
	}
	defer in.Close()
	info, err := in.Stat()
	if err != nil {
		return err
	}
	one := piece{from: from, to: to, size: info.Size(), changed: info.ModTime(), hidden: filepath.Join(filepath.Dir(to), "."+filepath.Base(to)+suffix)}
	if is, err := os.Lstat(to); err == nil {
		if one.had = is.Mode().IsRegular() && is.Size() == one.size && l.there(to) && sameContents(ctx, in, to); !one.had {
			return ErrTaken
		}
		l.pieces = append(l.pieces, one)
		if copied != nil {
			copied(one.size)
		}
		return nil
	}
	if err := l.folder(filepath.Dir(to)); err != nil {
		return explain(err)
	}
	underWay.Store(one.hidden, true)
	l.pieces = append(l.pieces, one)
	out, err := os.OpenFile(one.hidden, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o644)
	if err != nil {
		return explain(err)
	}
	total := int64(0)
	for {
		if err = ctx.Err(); err != nil {
			break
		}
		var n int64
		n, err = io.CopyN(out, in, atATime)
		total += n
		if n > 0 {
			if failed := out.Sync(); failed != nil {
				err = failed
				break
			}
			if copied != nil {
				copied(n)
			}
		}
		if err != nil {
			break
		}
	}
	if errors.Is(err, io.EOF) {
		err = nil
	}
	if closed := out.Close(); err == nil {
		err = closed
	}
	if err == nil && total != one.size {
		err = ErrChanged
	}
	if err != nil {
		// A drive that is gone can say anything.
		if ctx.Err() == nil && !l.there(filepath.Dir(to)) {
			return ErrGone
		}
		return explain(err)
	}
	// The time a file was changed is how the libraries know it again.
	_ = os.Chtimes(one.hidden, one.changed, one.changed)
	return nil
}

// Also copies a file that others use too, such as the picture of an album of
// which some songs move. The old one stays. One that is there is enough.
func (l *Load) Also(ctx context.Context, from, to string) error {
	if _, err := os.Lstat(to); err == nil {
		return nil
	}
	err := l.Copy(ctx, from, to, nil)
	if err == nil {
		l.pieces[len(l.pieces)-1].stays = true
	}
	return err
}

// Place gives the copies their real names. When that does not work for all
// of them, none has it.
func (l *Load) Place() error {
	for _, one := range l.pieces {
		if one.had {
			l.placed++
			continue
		}
		info, err := os.Stat(one.from)
		if err == nil && (info.Size() != one.size || !info.ModTime().Equal(one.changed)) {
			err = ErrChanged
		}
		if err == nil {
			if _, taken := os.Lstat(one.to); taken == nil {
				err = ErrTaken
			} else if !l.there(filepath.Dir(one.to)) {
				err = ErrGone
			}
		}
		if err == nil {
			err = os.Rename(one.hidden, one.to)
		}
		if err != nil {
			l.Drop()
			return explain(err)
		}
		l.placed++
	}
	// The names have to be on the disk too before the old files go.
	for _, one := range l.pieces {
		if dir, err := os.Open(filepath.Dir(one.to)); err == nil {
			_ = dir.Sync()
			dir.Close()
		}
	}
	return nil
}

// Drop takes the copies away again. The old files are as they were.
func (l *Load) Drop() {
	for i, one := range l.pieces {
		switch {
		case one.had:
		case i < l.placed:
			_ = os.Remove(one.to)
		default:
			_ = os.Remove(one.hidden)
		}
		underWay.Delete(one.hidden)
	}
	// The deepest folder is first. One that something else is in stays.
	for _, dir := range l.made {
		_ = os.Remove(dir)
	}
	l.pieces, l.placed, l.made = nil, 0, nil
}

// sameContents reads both files. One of them is about to be deleted, so that
// they look alike is not enough.
func sameContents(ctx context.Context, a io.Reader, path string) bool {
	b, err := os.Open(path)
	if err != nil {
		return false
	}
	defer b.Close()
	one, two := make([]byte, 1<<20), make([]byte, 1<<20)
	for ctx.Err() == nil {
		n, errA := io.ReadFull(a, one)
		m, errB := io.ReadFull(b, two)
		if n != m || !bytes.Equal(one[:n], two[:m]) {
			return false
		}
		if errA != nil || errB != nil {
			ended := func(err error) bool { return errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF) }
			return ended(errA) && ended(errB)
		}
	}
	return false
}

// Clear deletes the old files, now that the new ones are in use. It answers
// with the first that could not be deleted.
func (l *Load) Clear() error {
	var failed error
	for _, one := range l.pieces {
		if one.stays {
			underWay.Delete(one.hidden)
			continue
		}
		if err := os.Remove(one.from); err != nil && !os.IsNotExist(err) && failed == nil {
			failed = fmt.Errorf("the old copy is still there: %w", err)
		}
		underWay.Delete(one.hidden)
	}
	l.pieces, l.placed, l.made = nil, 0, nil
	return failed
}

// explain puts what a disk says in words.
func explain(err error) error {
	switch {
	case errors.Is(err, syscall.ENOSPC), errors.Is(err, syscall.EDQUOT):
		return ErrFull
	case errors.Is(err, syscall.EFBIG):
		return ErrTooBig
	case errors.Is(err, syscall.EIO), errors.Is(err, syscall.ENODEV), errors.Is(err, syscall.ENXIO), errors.Is(err, syscall.EROFS):
		return ErrGone
	}
	return err
}
