package main

import (
	"encoding/json"
	"fmt"
	"math"
	"os"
	"testing"
	"time"
)

// seedChurch gives the fake console a church's room / stream / nursery /
// atrium routing (matrices 1-4), named like a real one.
func seedChurch(f *fakeWing) {
	names := map[string]string{
		"/mtx/1": "FOH", "/mtx/2": "LIVESTREAM", "/mtx/3": "NURSERY", "/mtx/4": "ATRIUM",
		"/main/2": "VOCALS", "/main/3": "DRUMS", "/main/4": "TRACKS",
		"/bus/3": "GUITAR", "/bus/4": "BASS", "/bus/7": "KEYS", "/bus/10": "GTAR BUS", "/bus/15": "FX V",
		"/ch/6": "AUDIENCE", "/ch/21": "PIANO",
	}
	for p, n := range names {
		f.desk(p+"/name", n)
		f.desk(p+"/$name", n)
	}
	const off = -999.0
	sends := map[string][4]float64{
		"/main/2": {3.9, 2.0, 1.9, -5.2},
		"/bus/3":  {4.0, -1.3, -2.3, -7.4},
		"/bus/7":  {0, 2.4, -2.9, -8},
		"/bus/10": {off, 3.5, -9.4, -18.5},
		"/bus/4":  {off, -1.3, -5.7, -14.8},
		"/main/3": {off, 3.8, -8.1, -16.8},
		"/main/4": {0, -1.7, -1.1, -8.2},
		"/bus/15": {-15, 0, -12.1, -16.1},
		"/ch/6":   {off, -12, off, off},
		"/ch/21":  {off, -6, off, off},
	}
	for p, lv := range sends {
		for i, v := range lv {
			n := fmt.Sprintf("%s/send/MX%d/", p, i+1)
			if v > off {
				f.desk(n+"on", int32(1))
				f.desk(n+"lvl", float32(v))
			}
		}
	}
	for i, db := range []float64{0, -1.7, -6, -4} {
		f.desk(fmt.Sprintf("/mtx/%d/fdr", i+1), float32(db))
	}
	f.desk("/ch/1/send/MX6/lvl", float32(-10)) // a level with the send off: not routed
}

func TestMixSends(t *testing.T) {
	f := newFakeWing(t)
	seedChurch(f)
	h := startWing(t, f, nil)

	read := func(q string) sendsData {
		t.Helper()
		_, data, err := h.Resource("w", "sends?"+q)
		if err != nil {
			t.Fatal(err)
		}
		var d sendsData
		if err := json.Unmarshal(data, &d); err != nil {
			t.Fatal(err, string(data))
		}
		return d
	}
	d := read("outs=mtx:1,mtx:2,mtx:3,mtx:4")
	if len(d.Outputs) != 4 || d.Outputs[1].Name != "LIVESTREAM" || d.Outputs[1].DB == nil || math.Abs(*d.Outputs[1].DB+1.7) > 0.01 {
		t.Fatalf("outputs: %+v", d.Outputs)
	}
	if len(d.Sources) != 10 {
		t.Fatalf("want the 10 routed sources, got %d", len(d.Sources))
	}
	by := map[string]sendRow{}
	for _, r := range d.Sources {
		by[r.Strip.ID] = r
	}
	if _, ok := by["ch:1"]; ok {
		t.Fatal("ch:1 isn't routed to these outputs")
	}
	drums := by["main:3"]
	if drums.Strip.Name != "DRUMS" || drums.Sends[0].Routed || !drums.Sends[1].Routed || math.Abs(*drums.Sends[1].DB-3.8) > 0.01 ||
		drums.Sends[1].Path != "/main/3/send/MX2/lvl" {
		t.Fatalf("drums: %+v", drums)
	}

	// the stream only: piano and the crowd mic feed it alone
	d = read("outs=mtx:2")
	if len(d.Sources) != 10 {
		t.Fatalf("stream sources: %d", len(d.Sources))
	}
	d = read("outs=mtx:1")
	if len(d.Sources) != 5 { // vocals, guitar, keys, tracks, FX
		t.Fatalf("room sources: %d", len(d.Sources))
	}

	// change one send: only that one moves on the console
	if _, err := act(h, "set_param", map[string]any{"path": "/main/2/send/MX1/lvl", "value": 5.9}); err != nil {
		t.Fatal(err)
	}
	if v := f.get("/main/2/send/MX1/lvl").f; v < 5.8 || v > 6.0 {
		t.Fatalf("room vocals: %v", v)
	}
	if v := f.get("/main/2/send/MX2/lvl").f; math.Abs(v-2) > 0.01 {
		t.Fatalf("stream vocals moved: %v", v)
	}
	waitFor(t, "level read back", 5*time.Second, func() bool {
		d := read("outs=mtx:1,mtx:2")
		for _, r := range d.Sources {
			if r.Strip.ID == "main:2" {
				return r.Sends[0].DB != nil && *r.Sends[0].DB > 5.8
			}
		}
		return false
	})

	// routing changed at the console: picked up on a rescan
	f.desk("/ch/21/send/MX1/on", int32(1))
	d = read("outs=mtx:1&rescan=1")
	if len(d.Sources) != 6 {
		t.Fatalf("after routing piano to the room: %d", len(d.Sources))
	}

	// only matrices
	if _, _, err := h.Resource("w", "sends?outs=bus:1"); err == nil {
		t.Fatal("bus as an output")
	}
}

// TestServeFakeChurchWing keeps a fake church console running for trying
// the widgets in a browser: WING_FAKE_SERVE=<file> go test -run
// TestServeFakeChurchWing -timeout 0 writes "osc native" ports to <file>.
func TestServeFakeChurchWing(t *testing.T) {
	out := os.Getenv("WING_FAKE_SERVE")
	if out == "" {
		t.Skip("set WING_FAKE_SERVE to run")
	}
	f := newFakeWing(t)
	seedChurch(f)
	os.WriteFile(out, []byte(fmt.Sprintf("%d %d\n", f.oscPort(), f.nativePort())), 0o644)
	select {}
}
