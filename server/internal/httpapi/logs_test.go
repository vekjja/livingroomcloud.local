package httpapi

import (
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestAccessLogIsDebugAndKeepsTheClientIP(t *testing.T) {
	s, base := testServer(t)

	res, err := http.Get(base + "/api/health?token=supersecret&dir=movies")
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != http.StatusOK {
		t.Fatalf("status %d", res.StatusCode)
	}

	missing, err := http.Get(base + "/api/does-not-exist")
	if err != nil {
		t.Fatal(err)
	}
	missing.Body.Close()

	before, err := os.ReadFile(s.LogFile)
	if err != nil {
		t.Fatal(err)
	}
	logs, err := http.Get(base + "/api/logs")
	if err != nil {
		t.Fatal(err)
	}
	defer logs.Body.Close()
	if logs.StatusCode != http.StatusOK {
		t.Fatalf("logs status %d", logs.StatusCode)
	}
	var page struct {
		OK    bool   `json:"ok"`
		Logs  string `json:"logs"`
		Next  int64  `json:"next"`
		EOF   bool   `json:"eof"`
		Reset bool   `json:"reset"`
	}
	if err := json.NewDecoder(logs.Body).Decode(&page); err != nil {
		t.Fatal(err)
	}
	if !page.OK || !page.EOF || page.Reset || page.Next <= 0 {
		t.Fatalf("logs page = %+v", page)
	}

	after, err := os.ReadFile(s.LogFile)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(after[len(before):]), "/api/logs") {
		t.Fatalf("polling the log wrote itself:\n%s", after[len(before):])
	}

	var health, notFound map[string]any
	for _, line := range strings.Split(string(before), "\n") {
		if !strings.Contains(line, `"msg":"🌐 request"`) {
			continue
		}
		var rec map[string]any
		if err := json.Unmarshal([]byte(line), &rec); err != nil {
			t.Fatalf("log line is not JSON: %s", line)
		}
		switch rec["path"] {
		case "/api/health":
			health = rec
		case "/api/does-not-exist":
			notFound = rec
		}
	}
	if health == nil || notFound == nil {
		t.Fatalf("missing access lines:\n%s", before)
	}
	if health["level"] != "DEBUG" {
		t.Fatalf("success level = %#v", health["level"])
	}
	if health["client"] == "" {
		t.Fatalf("client = %#v", health["client"])
	}
	if strings.Contains(fmt.Sprint(health["client"]), ":") {
		t.Fatalf("client should be an IP, got %#v", health["client"])
	}
	if health["method"] != "GET" || health["status"] != float64(200) {
		t.Fatalf("health record = %#v", health)
	}
	if _, ok := health["duration_ms"]; !ok {
		t.Fatalf("duration missing: %#v", health)
	}
	if health["request_id"] == "" {
		t.Fatalf("request id missing: %#v", health)
	}
	if strings.Contains(string(before), "supersecret") {
		t.Fatal("token was written to the log")
	}
	query := fmt.Sprint(health["query"])
	if !strings.Contains(query, "dir=movies") || !strings.Contains(query, "token=") || strings.Contains(query, "supersecret") {
		t.Fatalf("query = %#v", health["query"])
	}
	if notFound["level"] != "WARN" || notFound["status"] != float64(404) {
		t.Fatalf("missing record = %#v", notFound)
	}

	follow, err := http.Get(fmt.Sprintf("%s/api/logs?offset=%d", base, page.Next))
	if err != nil {
		t.Fatal(err)
	}
	defer follow.Body.Close()
	var more struct {
		OK   bool   `json:"ok"`
		Logs string `json:"logs"`
		EOF  bool   `json:"eof"`
	}
	if err := json.NewDecoder(follow.Body).Decode(&more); err != nil {
		t.Fatal(err)
	}
	if !more.OK || !more.EOF || strings.Contains(more.Logs, "/api/health") {
		t.Fatalf("follow-up page = %+v", more)
	}
}

func TestReadLogTailKeepsTheNewestLines(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "livingroom.log")
	var b strings.Builder
	for i := 0; i < 40; i++ {
		fmt.Fprintf(&b, "line-%02d this is a log row\n", i)
	}
	if err := os.WriteFile(path, []byte(b.String()), 0o644); err != nil {
		t.Fatal(err)
	}
	chunk, _, next, eof, err := readLogTail(path, 80)
	if err != nil {
		t.Fatal(err)
	}
	if !eof || next != int64(len(b.String())) {
		t.Fatalf("eof=%v next=%d size=%d", eof, next, len(b.String()))
	}
	text := string(chunk)
	if strings.Contains(text, "line-00") || !strings.Contains(text, "line-39") {
		t.Fatalf("tail = %q", text)
	}
	if strings.Contains(text, "\n") && !strings.HasPrefix(strings.TrimLeft(text, "\n"), "line-") {
		t.Fatalf("tail starts mid-line: %q", text)
	}
}

func TestReadLogAtResetsAfterRoll(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "livingroom.log")
	body := []byte("one\ntwo\n")
	if err := os.WriteFile(path, body, 0o644); err != nil {
		t.Fatal(err)
	}
	_, _, next, _, reset, err := readLogAt(path, 0, 100)
	if err != nil || reset || next != int64(len(body)) {
		t.Fatalf("next=%d reset=%v err=%v", next, reset, err)
	}
	if err := os.WriteFile(path, []byte("fresh\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	chunk, _, _, _, reset, err := readLogAt(path, next+10, 100)
	if err != nil {
		t.Fatal(err)
	}
	if !reset || string(chunk) != "fresh\n" {
		t.Fatalf("reset=%v chunk=%q", reset, chunk)
	}
}

func TestLogFileRollsOver(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "livingroom.log")
	f, err := os.OpenFile(path, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	if _, err := f.WriteString(strings.Repeat("x", 80)); err != nil {
		t.Fatal(err)
	}
	lf := &logFile{path: path, max: 50, f: f}
	lf.rotateLocked()
	st, err := f.Stat()
	if err != nil {
		t.Fatal(err)
	}
	if st.Size() != 0 {
		t.Fatalf("size = %d", st.Size())
	}
	old, err := os.ReadFile(path + ".1")
	if err != nil {
		t.Fatal(err)
	}
	if len(old) != 80 {
		t.Fatalf("backup = %d bytes", len(old))
	}
}
