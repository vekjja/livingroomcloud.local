package videos

import (
	"bytes"
	"encoding/binary"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"testing"
	"time"
)

func putBox(buf *bytes.Buffer, typ string, payload []byte) {
	var hdr [8]byte
	binary.BigEndian.PutUint32(hdr[0:4], uint32(8+len(payload)))
	copy(hdr[4:8], typ)
	buf.Write(hdr[:])
	buf.Write(payload)
}

func stcoBox(offset uint32) []byte {
	body := make([]byte, 12)
	binary.BigEndian.PutUint32(body[4:8], 1)
	binary.BigEndian.PutUint32(body[8:12], offset)
	var buf bytes.Buffer
	putBox(&buf, "stco", body)
	return buf.Bytes()
}

func writeMP4(t *testing.T, name string, data []byte) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), name)
	if err := os.WriteFile(path, data, 0o644); err != nil {
		t.Fatal(err)
	}
	return path
}

func openReader(t *testing.T, path string) io.ReadSeekCloser {
	t.Helper()
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	st, err := f.Stat()
	if err != nil {
		f.Close()
		t.Fatal(err)
	}
	return NewPlayReader(f, st)
}

func readAll(t *testing.T, r io.ReadSeekCloser) []byte {
	t.Helper()
	got, err := io.ReadAll(r)
	if err != nil {
		t.Fatal(err)
	}
	return got
}

func TestSlowStartIndexIsServedFirst(t *testing.T) {
	// ftyp, then the picture, then the index. The sample byte "A" is at
	// disk offset 24. After the index moves in front, that byte follows
	// ftyp + moov + the mdat header.
	var raw bytes.Buffer
	putBox(&raw, "ftyp", []byte("isom...."))
	putBox(&raw, "mdat", []byte("ABCD"))
	moov := stcoBox(24)
	putBox(&raw, "moov", moov)
	path := writeMP4(t, "slow.mp4", raw.Bytes())

	r := openReader(t, path)
	defer r.Close()
	got := readAll(t, r)
	if bytes.Equal(got, raw.Bytes()) {
		t.Fatal("index was left at the end of the file")
	}
	if !bytes.HasPrefix(got, raw.Bytes()[:16]) {
		t.Fatalf("ftyp changed: %q", got[:16])
	}
	if string(got[20:24]) != "moov" {
		t.Fatalf("moov is not in front of mdat: %q", got[16:28])
	}
	end, err := r.Seek(0, io.SeekEnd)
	if err != nil {
		t.Fatal(err)
	}
	// Nothing is dropped, so the reordered file is the same length.
	if end != int64(raw.Len()) {
		t.Fatalf("size = %d, want %d", end, raw.Len())
	}
	// ftyp + moov box + mdat header. The sample byte follows those.
	sampleAt := int64(16 + 8 + len(moov) + 8)
	if _, err := r.Seek(sampleAt, io.SeekStart); err != nil {
		t.Fatal(err)
	}
	var one [1]byte
	if _, err := io.ReadFull(r, one[:]); err != nil {
		t.Fatal(err)
	}
	if one[0] != 'A' {
		t.Fatalf("sample byte = %q, want A", one[0])
	}

	req := httptest.NewRequest(http.MethodGet, "/v.mp4", nil)
	req.Header.Set("Range", "bytes="+strconv.FormatInt(sampleAt, 10)+"-"+strconv.FormatInt(sampleAt, 10))
	rr := httptest.NewRecorder()
	http.ServeContent(rr, req, "slow.mp4", time.Unix(0, 0), r)
	if rr.Code != http.StatusPartialContent {
		t.Fatalf("status = %d, body %q", rr.Code, rr.Body.Bytes())
	}
	if rr.Body.String() != "A" {
		t.Fatalf("range body = %q", rr.Body.Bytes())
	}
}

func TestFastStartFileIsUnchanged(t *testing.T) {
	var raw bytes.Buffer
	putBox(&raw, "ftyp", []byte("isom...."))
	putBox(&raw, "moov", stcoBox(40))
	putBox(&raw, "mdat", []byte("ABCD"))
	path := writeMP4(t, "fast.mp4", raw.Bytes())
	r := openReader(t, path)
	defer r.Close()
	got := readAll(t, r)
	if !bytes.Equal(got, raw.Bytes()) {
		t.Fatalf("fast-start file was rewritten (%d bytes vs %d)", len(got), raw.Len())
	}
}

func TestUnknownBoxIsLeftAlone(t *testing.T) {
	var raw bytes.Buffer
	putBox(&raw, "ftyp", []byte("isom...."))
	putBox(&raw, "meta", []byte("nope"))
	putBox(&raw, "mdat", []byte("ABCD"))
	putBox(&raw, "moov", stcoBox(24))
	path := writeMP4(t, "odd.mp4", raw.Bytes())
	r := openReader(t, path)
	defer r.Close()
	got := readAll(t, r)
	if !bytes.Equal(got, raw.Bytes()) {
		t.Fatal("file with an unknown box was rewritten")
	}
}
