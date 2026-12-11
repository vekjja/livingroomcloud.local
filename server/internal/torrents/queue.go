package torrents

import (
	"context"
	"log/slog"
	"net/http"
	"net/url"
	"slices"
	"strings"
)

// One download runs at a time: the first in line that nobody has paused or
// stopped. keepQueue sees to that each time the list is read. It starts that
// one when it is not going, and stops any other that is. So a download that
// finishes is followed by the next, and one that is put first in line starts.
//
// A torrent that is stopped in qBittorrent and has none of these marks is
// waiting for its turn, whatever stopped it. The marks are tags in
// qBittorrent, so they outlast a restart.
const (
	// stoppedTag: somebody stopped it, and its files were deleted.
	stoppedTag = "stopped"
	// pausedTag: somebody paused it. It is passed over until it is resumed.
	pausedTag = "paused"
	// holdTag: it was running when it was paused. Nothing else starts then,
	// or pausing would only ever bring on the next one. That lasts until
	// something is started by hand, or the download is stopped or deleted.
	holdTag = "hold"
)

// Marks from before the queue went on by itself, which mean nothing now.
var oldTags = []string{"parked", "chosen"}

// keepQueue has the download that is next in line run, and no other. changed
// says whether anything was asked of qBittorrent, so the list is out of date.
// The caller holds queueMu, from before the list was read.
func (c *Client) keepQueue(ctx context.Context, qb *qbit, list []remoteTorrent) (changed bool, err error) {
	next := c.nextInLine(list)
	start, old := false, false
	for _, t := range list {
		hash := hashOf(t)
		if hash == "" || c.isStaged(t.Hash, t.Tags) || finishedTorrent(t) {
			continue
		}
		old = old || slices.ContainsFunc(oldTags, func(tag string) bool { return hasTag(t.Tags, tag) })
		if hash == next {
			start = pausedState(t.State)
			continue
		}
		// One that is being checked is not downloading, and is left to it.
		if (activeState(t.State) || queuedState(t.State)) && !strings.HasPrefix(t.State, "checking") {
			changed = true
			if err := c.stopTorrent(ctx, qb, hash); err != nil {
				return changed, err
			}
		}
	}
	if old {
		changed = true
		c.untag(ctx, qb, "all", oldTags...)
	}
	if start {
		changed = true
		slog.Info("🧲 next download started", "hash", next)
		if err := c.startTorrent(ctx, qb, next); err != nil {
			return changed, err
		}
	}
	return changed, nil
}

// nextInLine is the download that should be running, or empty when none
// should. One that qBittorrent cannot go on with is passed over, so that it
// does not keep the rest waiting.
func (c *Client) nextInLine(list []remoteTorrent) string {
	if c.onHold(list) {
		return ""
	}
	for _, item := range c.queueLine(list) {
		if !item.Paused && !item.Stopped && item.State != "error" && item.State != "missingFiles" {
			return item.Hash
		}
	}
	return ""
}

// onHold reports whether the download that was running was paused.
func (c *Client) onHold(list []remoteTorrent) bool {
	return slices.ContainsFunc(list, func(t remoteTorrent) bool {
		return hasTag(t.Tags, holdTag) && !finishedTorrent(t) && !c.isStopped(t.Hash, t.Tags)
	})
}

// isPaused reports whether somebody paused the download.
func (c *Client) isPaused(t remoteTorrent) bool {
	return hasTag(t.Tags, pausedTag) && !c.isStopped(t.Hash, t.Tags)
}

// startNow has a download run that somebody asked for. It goes first in line,
// and whatever was paused does not hold the queue any more.
func (c *Client) startNow(ctx context.Context, qb *qbit, list []remoteTorrent, hash string) error {
	c.markStopped(hash, false)
	c.untag(ctx, qb, hash, pausedTag, stoppedTag)
	c.untag(ctx, qb, "all", holdTag)
	for i := range list {
		list[i].Tags = withoutTags(list[i].Tags, holdTag)
		if hashOf(list[i]) == hash {
			list[i].Tags = withoutTags(list[i].Tags, pausedTag, stoppedTag)
			// It is started below whatever it was doing, as qBittorrent can
			// also be asked to have another go at one that went wrong.
			list[i].State = "stoppedDL"
		}
	}
	line := c.queueLine(list)
	at := slices.IndexFunc(line, func(item Download) bool { return item.Hash == hash })
	if at > 0 {
		item := line[at]
		line = slices.Insert(slices.Delete(line, at, at+1), 0, item)
		// The order is remembered here too, so this is not what it fails on.
		if err := c.applyQueueOrder(ctx, qb, line); err != nil {
			slog.Warn("🧲 could not put a download first in line", "hash", hash, "err", err)
		}
	}
	if err := c.setDownloadSlots(ctx, qb, 1); err != nil {
		return err
	}
	if _, err := c.keepQueue(ctx, qb, list); err != nil {
		return err
	}
	if at < 0 {
		// The list could not be read. Start it all the same: the queue is
		// put right the next time.
		return c.startTorrent(ctx, qb, hash)
	}
	return nil
}

func (c *Client) startTorrent(ctx context.Context, qb *qbit, hash string) error {
	return c.postAny(ctx, qb, []string{"torrents/start", "torrents/resume"}, url.Values{
		"hashes": {hash},
	})
}

func (c *Client) stopTorrent(ctx context.Context, qb *qbit, hash string) error {
	return c.postAny(ctx, qb, []string{"torrents/stop", "torrents/pause"}, url.Values{
		"hashes": {hash},
	})
}

func (c *Client) tag(ctx context.Context, qb *qbit, hash string, tags ...string) error {
	_, err := c.form(ctx, qb, http.MethodPost, "torrents/addTags", url.Values{
		"hashes": {hash}, "tags": {strings.Join(tags, ",")},
	})
	return err
}

func (c *Client) untag(ctx context.Context, qb *qbit, hash string, tags ...string) {
	_, _ = c.form(ctx, qb, http.MethodPost, "torrents/removeTags", url.Values{
		"hashes": {hash}, "tags": {strings.Join(tags, ",")},
	})
}

func hashOf(t remoteTorrent) string { return strings.ToLower(strings.TrimSpace(t.Hash)) }

func withoutTags(tags string, drop ...string) string {
	var kept []string
	for _, tag := range strings.Split(tags, ",") {
		if tag = strings.TrimSpace(tag); tag != "" && !slices.ContainsFunc(drop, func(d string) bool { return strings.EqualFold(d, tag) }) {
			kept = append(kept, tag)
		}
	}
	return strings.Join(kept, ",")
}
