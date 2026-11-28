package httpapi

import (
	"context"
	"encoding/json"
	"sync"

	"github.com/coder/websocket"
)

type socket struct {
	conn *websocket.Conn
	mu   sync.Mutex
}

func (s *socket) Text(ctx context.Context, v any) error {
	b, err := json.Marshal(v)
	if err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.conn.Write(ctx, websocket.MessageText, b)
}

func (s *socket) Binary(ctx context.Context, b []byte) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.conn.Write(ctx, websocket.MessageBinary, b)
}
