package httpapi

import (
	"context"
	"log/slog"
)

// emojiHandler marks warnings and errors so they stand out in the log file.
// Each message already starts with its own topic emoji.
type emojiHandler struct {
	slog.Handler
}

func (h emojiHandler) Handle(ctx context.Context, r slog.Record) error {
	switch {
	case r.Level >= slog.LevelError:
		r.Message = "❌ " + r.Message
	case r.Level >= slog.LevelWarn:
		r.Message = "⚠️ " + r.Message
	}
	return h.Handler.Handle(ctx, r)
}

func (h emojiHandler) WithAttrs(attrs []slog.Attr) slog.Handler {
	return emojiHandler{h.Handler.WithAttrs(attrs)}
}

func (h emojiHandler) WithGroup(name string) slog.Handler {
	return emojiHandler{h.Handler.WithGroup(name)}
}
