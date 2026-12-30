package store

import (
	"bytes"
	"maps"
	"regexp"
	"slices"
	"strings"
	"unicode/utf8"
)

// searchedPart is the number of bytes at the start of each report that the filter looks at. A real
// report is far shorter. So many large reports do not add up in memory.
const searchedPart = 1_000_000

// Reports holds the texts of the reports for the filter of the list, and for nothing else: a
// report that a person opens is read again, because the file can be a new one by then. Each
// report is read and put into its searchForm one time, so that a key press only searches. A
// report that could not be read is not tried again before Retry, for the same reason. Update takes
// the text of a report that was read for the screen.
type Reports struct {
	// Read opens one report. It is OpenReport; a test can put a counter around it.
	Read   func(dir, id, mdRel string) (Report, error)
	dir    string
	sums   map[string]string     // the SHA-256 of the report, by id and path
	texts  map[string]searchText // by the SHA-256 of the report, so that equal reports are one text
	failed map[string]error      // why there is no text, by id and path
}

// searchText is the first part of a report in its searchForm.
type searchText struct {
	text    string
	partial bool // the report is longer
}

func searchTextOf(r Report) searchText {
	first := r.Bytes[:searchEnd(r.Bytes)]
	return searchText{searchForm(CleanReport(string(first))), len(first) < len(r.Bytes)}
}

// firstReference finds the reference that starts a text.
var firstReference = regexp.MustCompile("^" + reference.String())

// searchEnd returns the end of the searched part. A character that the limit cuts does not count, also one that
// is written as a reference like &#233;. The cleaner would make U+FFFD of its first half.
func searchEnd(b []byte) int {
	if len(b) <= searchedPart {
		return len(b)
	}
	if at := bytes.LastIndexByte(b[:searchedPart], '&'); at >= 0 {
		if at+len(firstReference.Find(b[at:])) > searchedPart {
			return at
		}
	}
	for at := searchedPart - 1; at > searchedPart-utf8.UTFMax; at-- {
		if _, size := utf8.DecodeRune(b[at:]); at+size > searchedPart {
			return at
		}
	}
	return searchedPart
}

// NewReports returns an empty set for the store at dir. It reads nothing yet.
func NewReports(dir string) *Reports {
	return &Reports{Read: OpenReport, dir: dir, sums: map[string]string{}, texts: map[string]searchText{}, failed: map[string]error{}}
}

// Retry makes the next search try the reports again that could not be read. Call it when the
// filter is opened: a file that came back is found then.
func (r *Reports) Retry() { clear(r.failed) }

// Partial reports whether a report that was read for the filter is longer than the part that Has
// looks at. A screen must say that, because Has does not find a word behind this part.
func (r *Reports) Partial() bool {
	for _, t := range r.texts {
		if t.partial {
			return true
		}
	}
	return false
}

// Update puts the report of e, which was read a moment ago for the screen, in the place of the older
// text. It reads no file. A report that no search has asked for yet waits for its first search.
func (r *Reports) Update(e Entry, report Report, err error) {
	key := reportKey(e)
	old, known := r.sums[key]
	if !known && r.failed[key] == nil {
		return
	}
	delete(r.sums, key)
	delete(r.failed, key)
	if !slices.Contains(slices.Collect(maps.Values(r.sums)), old) { // no other run has the older text
		delete(r.texts, old)
	}
	if err != nil {
		r.failed[key] = err
		return
	}
	r.keep(key, report)
}

func (r *Reports) keep(key string, report Report) {
	r.sums[key] = report.SHA256
	if _, known := r.texts[report.SHA256]; !known {
		r.texts[report.SHA256] = searchTextOf(report)
	}
}

func reportKey(e Entry) string { return e.ID + "\n" + e.MD }

// Has reports whether the first part of the report of e holds q, which must be in its searchForm.
func (r *Reports) Has(e Entry, q string) (bool, error) {
	key := reportKey(e)
	if err := r.failed[key]; err != nil {
		return false, err
	}
	if _, known := r.sums[key]; !known {
		report, err := r.Read(r.dir, e.ID, e.MD)
		if err != nil {
			r.failed[key] = err
			return false, err
		}
		r.keep(key, report)
	}
	return strings.Contains(r.texts[r.sums[key]].text, q), nil
}
