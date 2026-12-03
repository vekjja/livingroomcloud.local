package videos

import (
	"strings"
	"testing"
)

func TestTrackLabelUsesTheLanguage(t *testing.T) {
	if got := trackLabel("audio", 0, stream{Language: "jpn"}); got != "Japanese" {
		t.Fatalf("label = %q", got)
	}
	if got := trackLabel("audio", 1, stream{Title: "Commentary", Language: "eng"}); got != "Commentary" {
		t.Fatalf("label = %q", got)
	}
	if got := trackLabel("subtitle", 0, stream{}); got != "Subtitle 1" {
		t.Fatalf("label = %q", got)
	}
}

func TestConversionKeepsTheEnglishAudio(t *testing.T) {
	p := probe{
		Video: &stream{Index: 0, Codec: "h264", PixFmt: "yuv420p"},
		Audios: []stream{
			{Index: 1, Codec: "aac", Language: "jpn"},
			{Index: 2, Codec: "eac3", Language: "eng", Title: "English"},
		},
		Subs: []stream{{Index: 3, Codec: "subrip", Language: "eng"}},
	}
	args := strings.Join(ffmpegArgs("in.mkv", "out.mp4", p, planFor(p)), " ")
	if !strings.Contains(args, "-map 0:0 -map 0:2 -map 0:3") || strings.Contains(args, "-map 0:1") {
		t.Fatalf("maps = %s", args)
	}
	if !strings.Contains(args, "language=eng") {
		t.Fatalf("audio = %s", args)
	}
}

func TestReencodeKeepsSeeksSmallAndTheRateSteady(t *testing.T) {
	p := probe{Video: &stream{Index: 0, Codec: "hevc", PixFmt: "yuv420p"}}
	args := strings.Join(ffmpegArgs("in.mkv", "out.mp4", p, planFor(p)), " ")
	for _, piece := range []string{"-g:v:0 48", "-keyint_min:v:0 48", "-maxrate:v:0 8M", "-bufsize:v:0 16M"} {
		if !strings.Contains(args, piece) {
			t.Fatalf("missing %s in %s", piece, args)
		}
	}
}

func TestAudioSwitchPutsTheChosenTrackFirst(t *testing.T) {
	p := probe{
		Video:  &stream{Index: 0, Codec: "h264"},
		Audios: []stream{{Index: 1, Codec: "aac", Language: "jpn"}, {Index: 2, Codec: "eac3", Language: "eng", Title: "English"}},
		Subs:   []stream{{Index: 3, Codec: "subrip", Language: "eng"}},
	}
	args := strings.Join(audioSwitchArgs("in.mkv", "out.mp4", p, 1), " ")
	if !strings.Contains(args, "-map 0:0 -map 0:2 -map 0:3") {
		t.Fatalf("maps = %s", args)
	}
	if !strings.Contains(args, "-c:a aac") || !strings.Contains(args, "language=eng") || !strings.Contains(args, "title=English") {
		t.Fatalf("audio = %s", args)
	}
	if !strings.Contains(args, "-c:s mov_text") {
		t.Fatalf("subs = %s", args)
	}
	if !strings.Contains(args, "-f mp4 ") {
		t.Fatalf("format = %s", args)
	}
}

func TestBrowserAudioFileRejectsATextTrack(t *testing.T) {
	p := probe{
		Format: "mov,mp4,m4a,3gp,3g2,mj2",
		Video:  &stream{Codec: "h264", PixFmt: "yuv420p"},
		Audios: []stream{{Codec: "aac", Language: "jpn"}, {Codec: "aac", Language: "eng"}},
		Extra:  1,
	}
	if err := browserAudioFile(p); err == nil {
		t.Fatal("text track was accepted")
	}
	p.Extra = 0
	if err := browserAudioFile(p); err != nil {
		t.Fatal(err)
	}
}

func TestAudioOrderKeepsEveryTrackWithTheChoiceFirst(t *testing.T) {
	p := probe{
		Video: &stream{Index: 0, Codec: "h264"},
		Audios: []stream{
			{Index: 1, Codec: "aac", Language: "jpn"},
			{Index: 2, Codec: "eac3", Language: "eng", Title: "English"},
		},
		Subs: []stream{{Index: 3, Codec: "subrip", Language: "eng"}},
	}
	args := strings.Join(audioOrderArgs("in.mkv", "out.mp4", p, 1), " ")
	if !strings.Contains(args, "-map 0:0 -map 0:2 -map 0:1") || strings.Contains(args, "-map 0:3") {
		t.Fatalf("maps = %s", args)
	}
	if !strings.Contains(args, "-sn") || !strings.Contains(args, "-map_chapters -1") || strings.Contains(args, "faststart") {
		t.Fatalf("subtitles = %s", args)
	}
	if !strings.Contains(args, "-disposition:a:0 default") || !strings.Contains(args, "-disposition:a:1 0") {
		t.Fatalf("disposition = %s", args)
	}
	if !strings.Contains(args, "-c:a:0 aac") || !strings.Contains(args, "-c:a:1 copy") {
		t.Fatalf("codecs = %s", args)
	}
}
