package tv

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"sync"
	"time"
)

// mpv speaks JSON over a Unix socket, one message per line. A command is
//
//	{"command": ["loadfile", "/a/b.mkv", "replace"], "request_id": 7}
//
// and mpv answers with the same request_id. Lines that carry "event" are
// things mpv reports by itself, such as a property that changed.

// message is one line from mpv: the answer to a command, or an event.
type message struct {
	Error     string          `json:"error"`
	Data      json.RawMessage `json:"data"`
	RequestID int64           `json:"request_id"`

	Event     string `json:"event"`
	Name      string `json:"name"`
	Reason    string `json:"reason"`
	FileError string `json:"file_error"`
}

var errClosed = errors.New("the TV player closed the connection")

// errUnplugged ends a session because the screen is gone.
var errUnplugged = errors.New("the screen was unplugged")

// conn is one connection to mpv. Any number of goroutines may send commands.
type conn struct {
	nc net.Conn

	writeMu sync.Mutex

	mu      sync.Mutex
	next    int64
	waiting map[int64]chan message
	events  []message
	closed  bool

	// wake holds one token while events are waiting to be read.
	wake chan struct{}
	done chan struct{}
}

func dial(ctx context.Context, socket string) (*conn, error) {
	var d net.Dialer
	nc, err := d.DialContext(ctx, "unix", socket)
	if err != nil {
		return nil, err
	}
	c := &conn{
		nc:      nc,
		waiting: map[int64]chan message{},
		wake:    make(chan struct{}, 1),
		done:    make(chan struct{}),
	}
	go c.read()
	return c, nil
}

// read hands each answer to the command that waits for it and queues the
// events. The queue has no limit: the reader of events also sends commands,
// and it must never be the reason this loop stops delivering their answers.
func (c *conn) read() {
	defer c.shut()
	scanner := bufio.NewScanner(c.nc)
	scanner.Buffer(make([]byte, 64<<10), 4<<20)
	for scanner.Scan() {
		var msg message
		if err := json.Unmarshal(scanner.Bytes(), &msg); err != nil {
			continue
		}
		if msg.Event != "" {
			c.mu.Lock()
			c.events = append(c.events, msg)
			c.mu.Unlock()
			select {
			case c.wake <- struct{}{}:
			default:
			}
			continue
		}
		c.mu.Lock()
		reply, ok := c.waiting[msg.RequestID]
		delete(c.waiting, msg.RequestID)
		c.mu.Unlock()
		if ok {
			reply <- msg
		}
	}
}

func (c *conn) shut() {
	c.mu.Lock()
	if c.closed {
		c.mu.Unlock()
		return
	}
	c.closed = true
	c.mu.Unlock()
	_ = c.nc.Close()
	close(c.done)
}

func (c *conn) close() { c.shut() }

// take returns the events that have arrived since the last call.
func (c *conn) take() []message {
	c.mu.Lock()
	defer c.mu.Unlock()
	events := c.events
	c.events = nil
	return events
}

// call sends one command and waits for mpv's answer.
func (c *conn) call(ctx context.Context, args ...any) (json.RawMessage, error) {
	reply := make(chan message, 1)
	c.mu.Lock()
	if c.closed {
		c.mu.Unlock()
		return nil, errClosed
	}
	c.next++
	id := c.next
	c.waiting[id] = reply
	c.mu.Unlock()
	forget := func() {
		c.mu.Lock()
		delete(c.waiting, id)
		c.mu.Unlock()
	}

	line, err := json.Marshal(map[string]any{"command": args, "request_id": id})
	if err != nil {
		forget()
		return nil, err
	}
	c.writeMu.Lock()
	_ = c.nc.SetWriteDeadline(time.Now().Add(5 * time.Second))
	_, err = c.nc.Write(append(line, '\n'))
	c.writeMu.Unlock()
	if err != nil {
		forget()
		c.shut()
		return nil, errClosed
	}

	select {
	case msg := <-reply:
		if msg.Error != "" && msg.Error != "success" {
			return nil, fmt.Errorf("mpv %v: %s", args[0], msg.Error)
		}
		return msg.Data, nil
	case <-c.done:
		return nil, errClosed
	case <-ctx.Done():
		forget()
		return nil, ctx.Err()
	}
}

// get reads one property into out.
func (c *conn) get(ctx context.Context, name string, out any) error {
	data, err := c.call(ctx, "get_property", name)
	if err != nil {
		return err
	}
	return json.Unmarshal(data, out)
}

func (c *conn) set(ctx context.Context, name string, value any) error {
	_, err := c.call(ctx, "set_property", name, value)
	return err
}
