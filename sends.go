package main

// Mix sends: how much of each source goes to each matrix output (the
// room speakers, the livestream, the nursery…), for the "Mix sends" and
// "Mix sends grid" widgets. The "sends?outs=mtx:1,mtx:2&meters=1"
// resource lists the picked outputs and, for every source that feeds at
// least one of them, its send on/off and level to each. Sources are found
// on the console (a send that is switched on), so the widgets follow the
// console's routing; a send that is off shows as "not routed" and can't be
// changed here (routing stays on the console).

import (
	"context"
	"fmt"
	"strconv"
	"strings"
	"sync"
	"time"
)

// sendSourceKinds are the strips that can feed a matrix.
var sendSourceKinds = []string{"ch", "aux", "bus", "main"}

type sendCell struct {
	Out    string   `json:"out"`    // "mtx:2"
	Routed bool     `json:"routed"` // the send is switched on
	DB     *float64 `json:"db,omitempty"`
	Path   string   `json:"path"` // the level parameter, for set_param
}

type sendRow struct {
	Strip stripView  `json:"strip"`
	Sends []sendCell `json:"sends"`
}

type sendsData struct {
	liveData
	Outputs []stripView `json:"outputs"`
	Sources []sendRow   `json:"sources"`
}

// sendScan remembers which sources feed which outputs (re-read now and
// then: routing changes at the console, or a snapshot loads).
type sendScan struct {
	mu      sync.Mutex
	at      map[string]time.Time  // outs key -> when scanned
	sources map[string][]stripRef // outs key -> sources found
	read    map[string]time.Time  // outs key -> when values were last read
}

func sendPath(src stripRef, out stripRef, leaf string) string {
	return src.Path() + "/send/MX" + strconv.Itoa(out.N) + "/" + leaf
}

// parseOuts reads "mtx:1,mtx:2"; only matrices.
func parseOuts(s string) ([]stripRef, error) {
	var outs []stripRef
	seen := map[stripRef]bool{}
	for _, part := range strings.Split(s, ",") {
		part = strings.TrimSpace(part)
		if part == "" {
			continue
		}
		r, err := parseStrip(part)
		if err != nil {
			return nil, err
		}
		if r.Kind != "mtx" {
			return nil, fmt.Errorf("%s isn't a matrix (mix sends go to matrices)", part)
		}
		if !seen[r] {
			seen[r] = true
			outs = append(outs, r)
		}
	}
	if len(outs) == 0 {
		return nil, fmt.Errorf("no outputs picked")
	}
	return outs, nil
}

func outsKey(outs []stripRef) string {
	ids := make([]string, len(outs))
	for i, o := range outs {
		ids[i] = o.ID()
	}
	return strings.Join(ids, ",")
}

// scanSources finds the strips with a send switched on to any of outs.
func (w *Wing) scanSources(ctx context.Context, outs []stripRef) []stripRef {
	var paths []string
	var cands []stripRef
	for _, k := range sendSourceKinds {
		for n := 1; n <= kinds[k].count; n++ {
			s := stripRef{k, n}
			cands = append(cands, s)
			for _, o := range outs {
				paths = append(paths, sendPath(s, o, "on"))
			}
		}
	}
	w.readAll(ctx, paths)
	var found []stripRef
	for _, s := range cands {
		for _, o := range outs {
			if v, ok := w.val(sendPath(s, o, "on")); ok && v.f >= 1 {
				found = append(found, s)
				break
			}
		}
	}
	return found
}

// sends builds the resource. srcPick, when not empty, is the widget's own
// list of sources (in its order) instead of the console's routing.
func (w *Wing) sends(ctx context.Context, outs []stripRef, srcPick []stripRef, withMeters bool, rescan bool) sendsData {
	key := outsKey(outs)
	sc := &w.sendScan
	sc.mu.Lock()
	if sc.at == nil {
		sc.at, sc.sources, sc.read = map[string]time.Time{}, map[string][]stripRef{}, map[string]time.Time{}
	}
	scanned := sc.at[key]
	sc.mu.Unlock()

	online := w.isOnline()
	var sources []stripRef
	if len(srcPick) > 0 {
		sources = srcPick
	} else if online && (rescan || scanned.IsZero() || time.Since(scanned) > 30*time.Second) {
		sources = w.scanSources(ctx, outs)
		sc.mu.Lock()
		sc.at[key], sc.sources[key], sc.read[key] = time.Now(), sources, time.Time{}
		sc.mu.Unlock()
	} else {
		sc.mu.Lock()
		sources = sc.sources[key]
		sc.mu.Unlock()
	}

	// keep the cells live: learn the send nodes (so native pushes update
	// them) and re-read when the native link can't be trusted
	if online {
		var toRead []string
		for _, s := range sources {
			for _, o := range outs {
				node := s.Path() + "/send/MX" + strconv.Itoa(o.N)
				w.learnNode(ctx, node)
				toRead = append(toRead, node+"/on", node+"/lvl")
			}
		}
		for _, o := range outs {
			toRead = append(toRead, o.Path()+"/fdr", o.Path()+"/mute")
		}
		w.mu.Lock()
		live := w.nativeLiveLocked()
		w.mu.Unlock()
		sc.mu.Lock()
		age := time.Since(sc.read[key])
		stale := sc.read[key].IsZero() || age > 30*time.Second || (!live && age > 2*time.Second)
		if stale {
			sc.read[key] = time.Now()
		}
		sc.mu.Unlock()
		if stale {
			w.readAll(ctx, toRead)
		}
	}

	all := append(append([]stripRef{}, sources...), outs...)
	w.markHot(all)
	if withMeters {
		w.meters.want(all)
	}
	ld := w.live(all, withMeters, "post")
	d := sendsData{liveData: ld, Outputs: []stripView{}, Sources: []sendRow{}}
	d.liveData.Strips = nil
	for i, s := range sources {
		row := sendRow{Strip: ld.Strips[i], Sends: []sendCell{}}
		for _, o := range outs {
			c := sendCell{Out: o.ID(), Path: sendPath(s, o, "lvl")}
			if v, ok := w.val(sendPath(s, o, "on")); ok {
				c.Routed = v.f >= 1
			}
			if v, ok := w.val(c.Path); ok {
				c.DB = fp(v.f)
			}
			row.Sends = append(row.Sends, c)
		}
		d.Sources = append(d.Sources, row)
	}
	d.Outputs = ld.Strips[len(sources):]
	return d
}
