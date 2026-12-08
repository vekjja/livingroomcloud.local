package remote

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
)

// Couch is the people this device's owner lets open it from outside,
// besides themselves: the email addresses of their Google accounts, what
// each may do, and how many the couch seats. The site keeps the list. The
// device only asks for it and changes it, through the relay, with the same
// proof of its key it shows for everything else.
type Couch struct {
	Guests []string `json:"guests"`
	// Roles is "admin", "downloader" or "viewer" for each address. A site
	// from before there were roles sends none, and then each guest had the
	// owner's reach.
	Roles map[string]string `json:"roles"`
	Max   int               `json:"max"`
}

// The roles a guest can have.
const (
	GuestAdmin      = "admin"
	GuestDownloader = "downloader"
	GuestViewer     = "viewer"
)

// Refused is a "no" to a change of the couch, in words for the owner: an
// address that is not one, a couch that is full, a device nobody owns yet.
type Refused struct{ Message string }

func (r *Refused) Error() string { return r.Message }

// ErrNoCouch is returned when the relay is too old to know about the couch.
var ErrNoCouch = errors.New("the relay does not offer sharing yet")

// GetCouch lists who is on the couch.
func (c *Client) GetCouch(ctx context.Context) (Couch, error) {
	return c.couch(ctx, http.MethodGet, "", "")
}

// Seat lets the person with this address open the device, as an admin, a
// downloader or a viewer. Seating somebody who is already on the couch
// changes their role. It answers with the couch as it is afterwards.
func (c *Client) Seat(ctx context.Context, email, role string) (Couch, error) {
	if role != GuestAdmin && role != GuestDownloader && role != GuestViewer {
		return Couch{Guests: []string{}, Roles: map[string]string{}}, &Refused{Message: "A guest is an admin, a downloader or a viewer"}
	}
	return c.couch(ctx, http.MethodPost, email, role)
}

// Unseat takes them off it again.
func (c *Client) Unseat(ctx context.Context, email string) (Couch, error) {
	return c.couch(ctx, http.MethodDelete, email, "")
}

func (c *Client) couch(ctx context.Context, method, email, role string) (Couch, error) {
	couch := Couch{Guests: []string{}, Roles: map[string]string{}}
	if !c.enabled() {
		return couch, ErrOff
	}
	email = strings.TrimSpace(email)
	if method != http.MethodGet && email == "" {
		return couch, &Refused{Message: "Type an email address"}
	}
	header, err := c.proof(ctx)
	if err != nil {
		return couch, err
	}
	query := url.Values{}
	if email != "" {
		query.Set("email", email)
	}
	if role != "" {
		query.Set("role", role)
	}
	target := c.relay.String() + "/v1/device/guests"
	if len(query) > 0 {
		target += "?" + query.Encode()
	}
	req, err := http.NewRequestWithContext(ctx, method, target, nil)
	if err != nil {
		return couch, err
	}
	req.Header = header
	res, err := c.http.Do(req)
	if err != nil {
		return couch, err
	}
	defer res.Body.Close()
	body := io.LimitReader(res.Body, 1<<16)
	switch {
	case res.StatusCode == http.StatusOK:
		err = json.NewDecoder(body).Decode(&couch)
		if couch.Guests == nil {
			couch.Guests = []string{}
		}
		if couch.Roles == nil {
			couch.Roles = map[string]string{}
		}
		return couch, err
	case res.StatusCode == http.StatusUpgradeRequired:
		return couch, ErrUpdateRequired
	case res.StatusCode == http.StatusNotFound || res.StatusCode == http.StatusMethodNotAllowed:
		return couch, ErrNoCouch
	case res.StatusCode == http.StatusConflict || res.StatusCode == http.StatusUnprocessableEntity:
		var failure struct {
			Error string `json:"error"`
		}
		_ = json.NewDecoder(body).Decode(&failure)
		if failure.Error == "" {
			failure.Error = "That could not be done"
		}
		return couch, &Refused{Message: failure.Error}
	}
	return couch, fmt.Errorf("the relay answered %s", res.Status)
}
