package videos

import (
	"context"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"
)

func TestKeepsHEVCThatABrowserPlays(t *testing.T) {
	mp4 := "mov,mp4,m4a,3gp,3g2,mj2"
	mkv := "matroska,webm"
	aac := []stream{{Index: 1, Codec: "aac"}}
	hevc := func(pix, tag string) *stream {
		return &stream{Index: 0, Codec: "hevc", PixFmt: pix, Tag: tag, Width: 3840, Height: 2160, FPS: 24}
	}
	dolby := hevc("yuv420p10le", "")
	dolby.DolbyOnly = true
	cases := []struct {
		name    string
		p       probe
		ready   bool
		copy    bool
		changes []string
	}{
		{"mp4 hvc1 plays as it is", probe{Format: mp4, Video: hevc("yuv420p", "hvc1"), Audios: aac}, true, true, nil},
		{"10-bit HDR plays as it is", probe{Format: mp4, Video: hevc("yuv420p10le", "hvc1"), Audios: aac}, true, true, nil},
		{"hev1 is renamed for Safari", probe{Container: "MP4", Format: mp4, Video: hevc("yuv420p", "hev1"), Audios: aac}, false, true,
			[]string{"HEVC named for Safari"}},
		{"mkv is only repackaged", probe{Container: "MKV", Format: mkv, Video: hevc("yuv420p10le", "[0][0][0][0]"), Audios: aac}, false, true,
			[]string{"MKV to MP4"}},
		{"mkv with surround audio", probe{Container: "MKV", Format: mkv, Video: hevc("yuv420p10le", ""), Audios: []stream{{Index: 1, Codec: "truehd"}}}, false, true,
			[]string{"TrueHD audio to AAC", "MKV to MP4"}},
		{"4:2:2 has no decoder in a phone", probe{Container: "MKV", Format: mkv, Video: hevc("yuv422p10le", ""), Audios: aac}, false, false,
			[]string{"HEVC video to H.264", "MKV to MP4"}},
		{"12-bit is re-encoded", probe{Container: "MKV", Format: mkv, Video: hevc("yuv420p12le", ""), Audios: aac}, false, false,
			[]string{"HEVC video to H.264", "MKV to MP4"}},
		{"dolby vision with nothing underneath", probe{Container: "MKV", Format: mkv, Video: dolby, Audios: aac}, false, false,
			[]string{"Dolby Vision video to H.264", "MKV to MP4"}},
	}
	for _, c := range cases {
		pl := planFor(c.p)
		if pl.ready != c.ready || pl.copyVideo != c.copy || !reflect.DeepEqual(pl.changes, c.changes) {
			t.Errorf("%s: ready=%v copy=%v changes=%q, want ready=%v copy=%v changes=%q",
				c.name, pl.ready, pl.copyVideo, pl.changes, c.ready, c.copy, c.changes)
		}
	}

	p := probe{Container: "MKV", Format: mkv, Video: hevc("yuv420p10le", ""), Audios: []stream{{Index: 1, Codec: "eac3", Language: "eng"}}}
	args := strings.Join(ffmpegArgsFor("in.mkv", "out.mp4", p, planFor(p), encoder{hardware: true, small: true}), " ")
	if !strings.Contains(args, "-c:v:0 copy -tag:v:0 hvc1") {
		t.Fatalf("HEVC should be copied under the name Safari plays: %s", args)
	}
	for _, not := range []string{"libx264", "h264_v4l2m2m", "scale=", "-threads"} {
		if strings.Contains(args, not) {
			t.Fatalf("a kept picture must not be touched, found %q in %s", not, args)
		}
	}
	// The audio copies keep the name too, or Safari loses the video.
	two := probe{Video: hevc("yuv420p", "hvc1"), Audios: []stream{{Index: 1, Codec: "aac"}, {Index: 2, Codec: "aac"}}}
	for name, got := range map[string][]string{
		"audio order":  audioOrderArgs("in.mp4", "out.mp4", two, 1),
		"audio switch": audioSwitchArgs("in.mp4", "out.mp4", two, 1),
	} {
		if !strings.Contains(strings.Join(got, " "), "-c:v:0 copy -tag:v:0 hvc1") {
			t.Errorf("%s: %v", name, got)
		}
	}
	if err := browserAudioFile(probe{Format: mp4, Video: hevc("yuv420p10le", "hvc1"), Audios: aac}); err != nil {
		t.Errorf("a kept HEVC file with AAC audio is playable: %v", err)
	}
	if err := browserAudioFile(probe{Format: mp4, Video: hevc("yuv420p10le", "hev1"), Audios: aac}); err == nil {
		t.Error("HEVC under hev1 does not play in Safari")
	}
}

func TestHEVCIsConvertedWhenKeepingIsTurnedOff(t *testing.T) {
	keepHEVC = false
	t.Cleanup(func() { keepHEVC = true })
	p := probe{Container: "MKV", Format: "matroska,webm",
		Video:  &stream{Index: 0, Codec: "hevc", PixFmt: "yuv420p", Tag: "hvc1"},
		Audios: []stream{{Index: 1, Codec: "aac"}}}
	pl := planFor(p)
	if pl.copyVideo || !reflect.DeepEqual(pl.changes, []string{"HEVC video to H.264", "MKV to MP4"}) {
		t.Fatalf("copy=%v changes=%q", pl.copyVideo, pl.changes)
	}
	if args := strings.Join(ffmpegArgs("in.mkv", "out.mp4", p, pl), " "); !strings.Contains(args, "-c:v:0 libx264") {
		t.Fatalf("args = %s", args)
	}
}

func TestProbeReadsTheTagAndDolbyVision(t *testing.T) {
	answer := func(side string) []byte {
		return []byte(`{"streams":[{"index":0,"codec_name":"hevc","codec_type":"video","codec_tag_string":"hev1",
			"width":3840,"height":2160,"pix_fmt":"yuv420p10le","r_frame_rate":"24000/1001","avg_frame_rate":"24000/1001",
			"disposition":{"attached_pic":0}` + side + `}],
			"format":{"format_name":"mov,mp4,m4a,3gp,3g2,mj2","duration":"120.5"}}`)
	}
	cases := []struct {
		name  string
		side  string
		dolby bool
	}{
		{"plain HDR", ``, false},
		{"HDR10 metadata only", `,"side_data_list":[{"side_data_type":"Mastering display metadata"}]`, false},
		{"profile 5", `,"side_data_list":[{"side_data_type":"DOVI configuration record","dv_profile":5,"dv_bl_signal_compatibility_id":0}]`, true},
		{"profile 8 over HDR10", `,"side_data_list":[{"side_data_type":"DOVI configuration record","dv_profile":8,"dv_bl_signal_compatibility_id":1}]`, false},
		{"profile 7 over HDR10", `,"side_data_list":[{"side_data_type":"DOVI configuration record","dv_profile":7,"dv_bl_signal_compatibility_id":6}]`, false},
	}
	for _, c := range cases {
		p, err := parseProbe(answer(c.side), "/library/Film.mp4")
		if err != nil {
			t.Fatalf("%s: %v", c.name, err)
		}
		v := p.Video
		if v == nil || v.Tag != "hev1" || v.Width != 3840 || v.Height != 2160 || v.FPS < 23.9 || v.FPS > 24 || p.Duration != 120.5 {
			t.Fatalf("%s: video = %+v", c.name, v)
		}
		if v.DolbyOnly != c.dolby {
			t.Errorf("%s: dolby only = %v, want %v", c.name, v.DolbyOnly, c.dolby)
		}
	}
}

// A 10-bit HEVC film in an MKV is repackaged, not re-encoded: the picture in
// the library is the same HEVC, under the name Safari plays.
func TestRepackagesHEVCWithoutReencoding(t *testing.T) {
	needFFmpeg(t)
	root := t.TempDir()
	src := filepath.Join(root, "film.mkv")
	run(t, "ffmpeg", "-v", "error",
		"-f", "lavfi", "-i", "testsrc2=duration=2:size=640x360:rate=24",
		"-f", "lavfi", "-i", "sine=duration=2",
		"-c:v", "libx265", "-preset", "ultrafast", "-pix_fmt", "yuv420p10le", "-c:a", "ac3", src)
	before, err := probeFile(context.Background(), src)
	if err != nil {
		t.Fatal(err)
	}
	if got := planFor(before); !got.copyVideo || got.ready {
		t.Fatalf("plan for the source = %+v", got)
	}
	lib := New(root, "/Videos", t.TempDir())
	lib.Settle = 0
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go lib.Run(ctx)
	deadline := time.Now().Add(60 * time.Second)
	for time.Now().Before(deadline) && statuses(lib)["/Videos/film.mp4"] != Ready {
		time.Sleep(100 * time.Millisecond)
	}
	out, err := lib.Source("/Videos/film.mp4")
	if err != nil {
		t.Fatalf("not converted: %v, items %+v", err, lib.Items())
	}
	p, err := probeFile(context.Background(), out)
	if err != nil {
		t.Fatal(err)
	}
	v := p.Video
	if v == nil || v.Codec != "hevc" || v.PixFmt != "yuv420p10le" || v.Tag != "hvc1" {
		t.Fatalf("library video = %+v, want the same 10-bit HEVC named hvc1", v)
	}
	if len(p.Audios) != 1 || p.Audios[0].Codec != "aac" {
		t.Fatalf("audio = %+v", p.Audios)
	}
	if !planFor(p).ready {
		t.Fatal("the repackaged file should be ready to play")
	}
	tracks, err := lib.Tracks(context.Background(), "/Videos/film.mp4")
	if err != nil || tracks.Video == nil || tracks.Video.Codec != "hevc" || !tracks.Video.TenBit {
		t.Fatalf("tracks = %+v, %v", tracks.Video, err)
	}
	if _, err := os.Stat(src); !os.IsNotExist(err) {
		t.Fatalf("the download should be gone: %v", err)
	}
}
