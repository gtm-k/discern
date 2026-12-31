package store

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"

	"github.com/charmbracelet/x/ansi"
)

// Entry mirrors the writer↔reader contract field-for-field (reader side).
// JSON tags match the keys written by the Node writer (B2) and defined in the B1 schema.
type Entry struct {
	ID          string   `json:"id"`
	Timestamp   string   `json:"timestamp"`
	Need        string   `json:"need"`
	Category    string   `json:"category_taxonomy"`
	Beneficiary string   `json:"beneficiary_type"`
	Outcome     string   `json:"outcome"`
	ReasonCode  string   `json:"reason_code"`
	Pick        *string  `json:"pick"`
	Confidence  *float64 `json:"confidence_overall"`
	JSON        string   `json:"json"`
	MD          string   `json:"md"`
	// Compare points at the runs/<id>.compare.json sidecar (the comparison
	// view artifact). Optional in the index: an old store written before the
	// sidecar existed unmarshals this to nil. The viewer asks this field only if the run has no
	// features file that counts, see readRun.
	Compare *string `json:"compare"`

	// Load and OpenRun set these fields from the files of the run, and with them Need, Outcome,
	// Pick and Confidence. The list keeps an Entry for each run, so give it only what a row needs. The
	// features file itself stands in Run.
	Sign       string `json:"-"` // "!", "*", "?" or empty; Need does not hold it
	Checked    bool   `json:"-"` // the features file is right and fits the other files
	NotChecked string `json:"-"` // why the run is not checked: NoResult, NoFit or NewerFormat
	Cause      string `json:"-"` // the file and the place behind NotChecked, one clean line with no text of the file
	IndexNeed  string `json:"-"` // need as index.json has it, with its sign
	warned     bool   // a row of the index or a reading of this session gave the sign "!"
}

// Comparison mirrors runs/<id>.compare.json field-for-field (reader side of the
// seam). The Node writer (tools/compare.mjs) is the sole author; Go only plots.
// It is governed by schemas/store-compare.schema.json — the two sides agree by
// construction, and the seam test parses a Node-written sidecar to prove it.
type Comparison struct {
	ID               string        `json:"id"`
	Need             string        `json:"need"`
	Axes             []string      `json:"axes"`
	DealbreakerRules []string      `json:"dealbreaker_rules"`
	Counts           Counts        `json:"counts"`
	RadarDefault     RadarDefault  `json:"radar_default"`
	Items            []CompareItem `json:"items"`
}

// Counts is the completeness summary: considered = eligible + removed.
type Counts struct {
	Considered int `json:"considered"`
	Eligible   int `json:"eligible"`
	Removed    int `json:"removed"`
}

// RadarDefault names the series the radar overlays by default (pick + rival).
// 0..2 entries; fewer than 2 means the radar is disabled for this run.
type RadarDefault struct {
	Series []string `json:"series"`
}

// CompareItem is one row of the tableau — one candidate considered by the run.
type CompareItem struct {
	Product            string  `json:"product"`
	Maker              string  `json:"maker"`
	Status             string  `json:"status"`
	DisqualifiedReason *string `json:"disqualified_reason"`
	DealbreakerRule    *string `json:"dealbreaker_rule"`
	DurableUnresolved  bool    `json:"durable_unresolved"`
	Scores             Scores  `json:"scores"`
}

// Scores holds the four derived axis values. Nullable fields are pointers so an
// honest null (not scored / not plotted) survives the round-trip and is not
// silently coerced to 0: fundamentals is nil when not shortlisted; consensus_norm
// and clean are nil for disqualified items.
type Scores struct {
	Fundamentals  *float64 `json:"fundamentals"`
	ConsensusRaw  int      `json:"consensus_raw"`
	ConsensusNorm *float64 `json:"consensus_norm"`
	Evidence      float64  `json:"evidence"`
	Clean         *float64 `json:"clean"`
}

// RowsError names the rows of index.json that Load left out. The other rows are loaded.
type RowsError struct {
	Rows []string // one message for each row, clean text
}

func (e *RowsError) Error() string { return strings.Join(e.Rows, "\n") }

// DamagedError says that index.json is there and holds no list that can be used. The run files are not
// touched by this, so the list can be made again from them.
type DamagedError struct {
	Reason string // clean text
}

func (e *DamagedError) Error() string { return "index.json is damaged: " + e.Reason }

// Load returns the runs that <dir>/index.json names, with clean text. The index says only which runs
// there are. What the list shows of a result comes from the files of each run, see readRun.
// If some rows cannot be used, Load returns the other rows AND a *RowsError. Each other
// error comes with no rows; it is a *DamagedError if the file holds no list, or one with more than
// 1,000 rows that cannot be used.
// A dir that exists without an index.json is a fresh, empty store (nil, nil);
// a path that doesn't exist or isn't a directory is an error — a typo'd
// --store path must not masquerade as an empty store.
func Load(dir string) ([]Entry, error) {
	es, err := loadIndex(dir)
	for i, e := range es {
		es[i] = readRun(dir, e, false).Entry
	}
	return es, err
}

// loadIndex returns the rows as they stand in the index, with clean text.
func loadIndex(dir string) ([]Entry, error) {
	b, err := readNormal(filepath.Join(dir, "index.json"), listLimit)
	if err != nil {
		return nil, indexError(dir, err)
	}
	return readRows(b)
}

// indexError says why index.json cannot be read. It gives no error for a folder that has none yet.
func indexError(dir string, err error) error {
	var fault fileFault
	if errors.As(err, &fault) {
		return &DamagedError{fault.Error()}
	}
	if !errors.Is(err, fs.ErrNotExist) {
		return cleanError(err)
	}
	st, err := os.Stat(dir)
	switch {
	case err != nil:
		return errors.New("no such directory")
	case !st.IsDir():
		return errors.New("not a directory")
	}
	return nil
}

const (
	// badRowLimit is the number of rows of index.json that Load can leave out. With one more the list is
	// damaged. Without a limit a file with millions of such rows would need a message for each of them.
	badRowLimit = 1000
	// levelLimit is the number of lists and objects of index.json that can stand inside each other. The list
	// itself is the first one. encoding/json has the same limit.
	levelLimit = 10_000
)

// readRows reads the list row by row. It stops at the first fault that makes the whole list a damaged one,
// so what stands behind this place changes nothing and costs nothing.
func readRows(b []byte) ([]Entry, error) {
	at := behindSpaces(b, 0)
	if at == len(b) || b[at] != '[' {
		return nil, noList(b)
	}
	l := rowList{rows: []Entry{}, numbers: map[string]int{}, warned: map[string]bool{}}
	at = behindSpaces(b, at+1)
	if at < len(b) && b[at] != ']' {
		for i := 1; ; i++ {
			end := endOfValue(b, at, levelLimit-1)
			if !json.Valid(b[at:end]) {
				return nil, noList(b)
			}
			if err := l.add(i, b[at:end]); err != nil {
				return nil, err
			}
			at = behindSpaces(b, end)
			if at == len(b) || b[at] != ',' {
				break
			}
			at = behindSpaces(b, at+1)
		}
	}
	if at == len(b) || b[at] != ']' || behindSpaces(b, at+1) != len(b) {
		return nil, noList(b)
	}
	return l.result()
}

// noList says why b holds no list. For a list with a fault encoding/json finds the same first fault as
// readRows, also one level more than levelLimit, and it reads nothing behind it.
func noList(b []byte) error {
	var list *[0]any // an array with no place, so that no value is kept
	err := json.Unmarshal(b, &list)
	var wrong *json.UnmarshalTypeError
	switch {
	case errors.As(err, &wrong):
		return &DamagedError{fmt.Sprintf("it holds one value of the kind %q and no list of runs", wrong.Value)}
	case err != nil:
		return &DamagedError{CleanText(err.Error())}
	}
	return &DamagedError{"it holds null and no list of runs"}
}

// rowList holds what is known of the rows that were read.
type rowList struct {
	rows    []Entry
	numbers map[string]int  // the number of the row that counts, by the id of its run
	left    []string        // one message for each row that is left out
	warned  map[string]bool // the runs that have the sign "!" in a row that is left out
}

// add takes row i. Only the first row of a run that can be used counts, so that no run is read two times. An
// error means that too many rows are left out.
func (l *rowList) add(i int, row json.RawMessage) error {
	e, err := readRow(row)
	if err == nil && l.numbers[e.ID] > 0 {
		err = fmt.Errorf("row %d already shows this run", l.numbers[e.ID])
	}
	if err == nil {
		l.rows, l.numbers[e.ID] = append(l.rows, e), i
		return nil
	}
	if len(l.left) == badRowLimit {
		return &DamagedError{"more than 1,000 of its rows cannot be used"}
	}
	id := rowID(row)
	l.left = append(l.left, CleanText(fmt.Sprintf("Row %d of index.json%s is left out: %v.", i, rowName(id), err)))
	if validID(id) && slices.ContainsFunc(valuesOf(row, "need"), func(need []byte) bool { return hasWarning(CleanText(textIn(need))) }) {
		l.warned[id] = true
	}
	return nil
}

func (l *rowList) result() ([]Entry, error) {
	for i, e := range l.rows {
		l.rows[i].warned = l.warned[e.ID]
	}
	if len(l.left) > 0 {
		return l.rows, &RowsError{Rows: l.left}
	}
	return l.rows, nil
}

// What each row must have, and the words that Discern writes into two of the fields (mirrors
// schemas/store-index.schema.json). A field that this version does not know is no fault.
var (
	requiredRowKeys = []string{"id", "timestamp", "need", "beneficiary_type", "outcome", "json", "md"}
	validOutcome    = map[string]bool{"RECOMMEND": true, "RECOMMEND_WITH_CAVEATS": true, "INSUFFICIENT_EVIDENCE": true}
	validFor        = map[string]bool{"self": true, "recipient": true}
)

// readRow reads one row of the index. A row that lacks something would show as an empty run, so
// it is refused with the reason. Everything is tested as it stands in the file and cleaned
// after that: a row whose id is right only after cleaning would open the files of another run.
func readRow(row json.RawMessage) (Entry, error) {
	var e *Entry
	if err := decodeExact(row, &e, true); err != nil {
		var wrong *json.UnmarshalTypeError
		if errors.As(err, &wrong) && wrong.Field != "" {
			return Entry{}, fmt.Errorf("the field %q cannot hold a value of the kind %q", wrong.Field, wrong.Value)
		} else if errors.As(err, &wrong) {
			return Entry{}, errors.New("it is not an object with the fields of a run")
		}
		return Entry{}, err
	}
	if e == nil {
		return Entry{}, errors.New("it is empty")
	}
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(row, &fields); err != nil {
		return Entry{}, err
	}
	for _, k := range requiredRowKeys {
		if v, ok := fields[k]; !ok || string(v) == "null" {
			return Entry{}, fmt.Errorf("the field %q is missing", k)
		}
	}
	if !validID(e.ID) {
		return Entry{}, errors.New("its id is not allowed")
	}
	if !validOutcome[e.Outcome] {
		return Entry{}, errors.New("the field \"outcome\" holds a word that Discern does not write")
	}
	if !validFor[e.Beneficiary] {
		return Entry{}, errors.New("the field \"beneficiary_type\" holds a word that Discern does not write")
	}
	paths := []struct{ field, is, want string }{
		{"json", e.JSON, "runs/" + e.ID + recordExt},
		{"md", e.MD, "runs/" + e.ID + reportExt},
	}
	if e.Compare != nil {
		paths = append(paths, struct{ field, is, want string }{"compare", *e.Compare, "runs/" + e.ID + compareExt})
	}
	for _, p := range paths {
		if p.is != p.want {
			return Entry{}, fmt.Errorf("the field %q is not \"%s\"", p.field, p.want)
		}
	}
	cleanStrings(e)
	return *e, nil
}

// textIn returns the text that a raw value of JSON stands for, and nothing if the value is no text.
func textIn(raw []byte) string {
	if raw[0] != '"' {
		return ""
	}
	return textOf(raw)
}

// rowID gives the id of a row that cannot be used. A row with two different ids has none.
func rowID(row json.RawMessage) string {
	id := ""
	for i, raw := range valuesOf(row, "id") {
		if i > 0 && textIn(raw) != id {
			return ""
		}
		id = textIn(raw)
	}
	return id
}

// rowName gives the id of a row for the message about it.
func rowName(id string) string {
	id = CleanText(id)
	if id == "" {
		return ""
	}
	// Truncate counts cells and cuts between two characters, also if one has several parts. And
	// no %q here: it would print the parts of an emoji as codes.
	return " (id \"" + ansi.Truncate(id, 60, "…") + "\")"
}

// Report is one reading of a report file. The bytes and their checksum come from the same
// reading, so a decision that rests on SHA256 is true for the text that Text gives.
type Report struct {
	Bytes  []byte // as they are in the file, not clean
	SHA256 string // of Bytes, 64 small hexadecimal digits
}

// Text returns the clean text of the report.
func (r Report) Text() string { return CleanReport(string(r.Bytes)) }

// OpenReport reads the report of run id. mdRel is the `md` field of the index row. It is
// untrusted on a shared or hand-edited store, so only the report of that run is read (see
// readRunFile).
func OpenReport(dir, id, mdRel string) (Report, error) {
	b, err := readRunFile(dir, id, mdRel, reportExt)
	if err != nil {
		return Report{}, cleanError(fmt.Errorf("read report %q: %w", mdRel, err))
	}
	return Report{Bytes: b, SHA256: checksum(b)}, nil
}

// LoadComparison reads and parses the comparison file of run id. compareRel is the `compare`
// field of the index row and is untrusted exactly like `md`, so it passes the SAME path rule.
// Returns nil + error for a refused path, a missing file, malformed JSON or the comparison of
// another run.
func LoadComparison(dir, id, compareRel string) (*Comparison, error) {
	b, err := readRunFile(dir, id, compareRel, compareExt)
	if err != nil {
		return nil, cleanError(fmt.Errorf("read comparison %q: %w", compareRel, err))
	}
	c, err := parseComparison(b, id)
	if err != nil {
		return nil, cleanError(err)
	}
	return c, nil
}

// parseComparison makes the comparison of run id from the bytes of its file.
func parseComparison(b []byte, id string) (*Comparison, error) {
	compareRel := "runs/" + id + compareExt // for the messages
	// The sidecar is the seam contract and a shared/hand-edited store is untrusted, so fail
	// closed on ANY deviation (parity with the path guards above): trailing data, a missing
	// required field (which would zero-value into a blank title / empty legend / disabled
	// radar), an unknown field, or a broken invariant.
	//
	// Pass 1 — presence of every required top-level key + no trailing data. Decoding into a
	// struct cannot distinguish an omitted field from a zero value, so check the raw keys.
	var raw map[string]json.RawMessage
	d1 := json.NewDecoder(bytes.NewReader(b))
	if err := d1.Decode(&raw); err != nil {
		return nil, fmt.Errorf("parse comparison %q: %w", compareRel, err)
	}
	if err := d1.Decode(new(json.RawMessage)); err != io.EOF {
		return nil, fmt.Errorf("invalid comparison %q: unexpected trailing data", compareRel)
	}
	for _, k := range requiredCompareKeys {
		if _, ok := raw[k]; !ok {
			return nil, fmt.Errorf("invalid comparison %q: missing required field %q", compareRel, k)
		}
	}
	// Nested required-field presence: the top-level check proves only that the keys
	// exist; a hand-edited store could still omit a NESTED required field (e.g.
	// items[].scores), which would zero-value into false null/zero axes. The schema's
	// object tree is shallow and finite — root → {counts, radar_default, items[] →
	// scores}, with only scalars below scores — so checking every level is exhaustive.
	if err := subKeys(raw, "counts", "considered", "eligible", "removed"); err != nil {
		return nil, fmt.Errorf("invalid comparison %q: %w", compareRel, err)
	}
	if err := subKeys(raw, "radar_default", "series"); err != nil {
		return nil, fmt.Errorf("invalid comparison %q: %w", compareRel, err)
	}
	var rawItems []map[string]json.RawMessage
	if err := json.Unmarshal(raw["items"], &rawItems); err != nil {
		return nil, fmt.Errorf("invalid comparison %q: items: %w", compareRel, err)
	}
	for i, it := range rawItems {
		for _, k := range []string{"product", "maker", "status", "disqualified_reason", "dealbreaker_rule", "durable_unresolved", "scores"} {
			if _, ok := it[k]; !ok {
				return nil, fmt.Errorf("invalid comparison %q: items[%d]: missing required field %q", compareRel, i, k)
			}
		}
		if err := subKeys(it, "scores", "fundamentals", "consensus_raw", "consensus_norm", "evidence", "clean"); err != nil {
			return nil, fmt.Errorf("invalid comparison %q: items[%d].%w", compareRel, i, err)
		}
	}
	// Pass 2 — strict typed decode (reject unknown fields and a field in other letters) +
	// invariant validation.
	var c Comparison
	if err := decodeExact(b, &c, false); err != nil {
		return nil, fmt.Errorf("parse comparison %q: %w", compareRel, err)
	}
	// The id is tested as it stands in the file, before the cleaning: an id that is right only
	// after it belongs to another run. The names are tested after it: two names that differ only
	// in a control code are one name on the screen, so they must fail as a duplicate.
	rawID := c.ID
	cleanStrings(&c)
	if err := c.validate(); err != nil {
		return nil, fmt.Errorf("invalid comparison %q: %w", compareRel, err)
	}
	// A comparison that was copied from another run would show its data under this run.
	if rawID != id {
		return nil, fmt.Errorf("comparison %q is for run %q, not %q (stale or corrupt index)", compareRel, rawID, id)
	}
	return &c, nil
}

// compareAxes is the canonical axis order every sidecar must carry (mirrors
// tools/compare.mjs AXES and schemas/store-compare.schema.json).
var compareAxes = [...]string{"fundamentals", "consensus", "evidence", "clean"}

// requiredCompareKeys are the top-level fields every sidecar must carry (mirrors the
// `required` set of schemas/store-compare.schema.json). Enforcing presence stops an
// omitted field from silently zero-valuing into an accepted-but-false comparison.
var requiredCompareKeys = []string{"id", "need", "axes", "dealbreaker_rules", "counts", "radar_default", "items"}

// scoresInRange reports whether an item's numeric scores are within contract bounds:
// fundamentals/consensus_norm/evidence/clean in [0,1] (null allowed for the nullable
// ones), consensus_raw >= 0. Mirrors the numeric bounds in store-compare.schema.json so
// a hand-edited sidecar with impossible values fails closed instead of sorting to the top.
func scoresInRange(s Scores) bool {
	unit := func(p *float64) bool { return p == nil || (*p >= 0 && *p <= 1) }
	return unit(s.Fundamentals) && unit(s.ConsensusNorm) && unit(&s.Evidence) && unit(s.Clean) && s.ConsensusRaw >= 0
}

// subKeys unmarshals raw[key] as a JSON object and requires each named field to be
// PRESENT (value may be null — only omission is rejected). Used for the nested contract
// objects the top-level presence check cannot reach.
func subKeys(raw map[string]json.RawMessage, key string, required ...string) error {
	var obj map[string]json.RawMessage
	if err := json.Unmarshal(raw[key], &obj); err != nil {
		return fmt.Errorf("%s: %w", key, err)
	}
	for _, k := range required {
		if _, ok := obj[k]; !ok {
			return fmt.Errorf("%s: missing required field %q", key, k)
		}
	}
	return nil
}

// validStatus is the closed set of item statuses (mirrors the schema enum).
var validStatus = map[string]bool{
	"pick": true, "runner_up": true, "eligible": true, "not_shortlisted": true, "disqualified": true,
}

// validate enforces the store-compare contract invariants that decoding alone cannot:
// the fixed axes, the status enum, count consistency (considered == items, removed ==
// disqualified, eligible == considered-removed), and a radar overlaying at most two series
// that each name a real item. Returns an error (fail closed) on any breach, so a hand-edited
// or version-skewed sidecar surfaces as an error instead of a plausible-but-false comparison.
func (c *Comparison) validate() error {
	if len(c.Axes) != len(compareAxes) {
		return fmt.Errorf("axes: want %v, got %v", compareAxes, c.Axes)
	}
	for i, a := range compareAxes {
		if c.Axes[i] != a {
			return fmt.Errorf("axes[%d]: want %q, got %q", i, a, c.Axes[i])
		}
	}
	byProduct := make(map[string]*CompareItem, len(c.Items))
	removed, pickCount := 0, 0
	for i := range c.Items {
		it := &c.Items[i]
		if it.Product == "" {
			return fmt.Errorf("items[%d]: empty product", i)
		}
		if !validStatus[it.Status] {
			return fmt.Errorf("items[%d] %q: invalid status %q", i, it.Product, it.Status)
		}
		if _, dup := byProduct[it.Product]; dup {
			return fmt.Errorf("items: duplicate product %q", it.Product)
		}
		byProduct[it.Product] = it
		if !scoresInRange(it.Scores) {
			return fmt.Errorf("items[%d] %q: score out of range (normalized axes must be 0..1, consensus_raw >= 0)", i, it.Product)
		}
		switch it.Status {
		case "disqualified":
			removed++
		case "pick":
			pickCount++
		}
	}
	if pickCount > 1 {
		return fmt.Errorf("items: %d picks, want at most 1", pickCount)
	}
	if c.Counts.Considered != len(c.Items) {
		return fmt.Errorf("counts.considered=%d but %d items", c.Counts.Considered, len(c.Items))
	}
	if c.Counts.Removed != removed {
		return fmt.Errorf("counts.removed=%d but %d disqualified items", c.Counts.Removed, removed)
	}
	if c.Counts.Eligible != c.Counts.Considered-c.Counts.Removed {
		return fmt.Errorf("counts not additive: considered=%d eligible=%d removed=%d",
			c.Counts.Considered, c.Counts.Eligible, c.Counts.Removed)
	}
	// Radar overlays at most two series. A removed (dealbreaker) item is NEVER plotted —
	// the fail-closed dealbreaker contract must hold in the radar too — series[0] is the
	// pick, and every plotted series must carry a fundamentals score to draw.
	if len(c.RadarDefault.Series) > 2 {
		return fmt.Errorf("radar_default.series: at most 2, got %d", len(c.RadarDefault.Series))
	}
	for j, s := range c.RadarDefault.Series {
		it, ok := byProduct[s]
		if !ok {
			return fmt.Errorf("radar_default.series references unknown product %q", s)
		}
		if it.Status == "disqualified" {
			return fmt.Errorf("radar_default.series[%d] %q is disqualified — removed items are never plotted", j, s)
		}
		if it.Scores.Fundamentals == nil {
			return fmt.Errorf("radar_default.series[%d] %q has no fundamentals score to plot", j, s)
		}
		if j == 0 && it.Status != "pick" {
			return fmt.Errorf("radar_default.series[0] %q must be the pick (status %q)", s, it.Status)
		}
	}
	return nil
}

// The four kinds of file of a run that the viewer may open: runs/<id> with one of these ends.
const (
	recordExt   = ".json"
	reportExt   = ".md"
	compareExt  = ".compare.json"
	featuresExt = ".features.compare.json"
	pageExt     = ".html" // only its place is named, it is never opened
)

// deviceName finds a name that Windows gives to a device and not to a file, also if more of the
// name follows ("nul.2026"). It reads small letters.
var deviceName = regexp.MustCompile("^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]|conin[$]|conout[$]) *(?:[.:]|$)")

// validID reports whether id can name the files of a run. The Node tools have the same rule
// (idProblem in tools/clean.mjs), and it asks for no property of the system that runs it: a store
// can move to another one, and a run must not come and go with it. An id is refused if
//   - it is no name of one file, or it has the colon of a drive or a stream of Windows;
//   - it begins with a point, like the unfinished files of a save;
//   - it ends like one of the longer kinds, in small or large letters: with the id "a.compare"
//     the record of one run would have the same name as the comparison of the run "a";
//   - Windows would open a device;
//   - it holds a sign that is not shown as it is, so that the name on the screen is not the name
//     of the file. The Node tools also refuse an accent as a second character.
func validID(id string) bool {
	if id == "" || id[0] == '.' || strings.ContainsAny(id, "/\\:") || hasRefusedSign(id) {
		return false
	}
	small := strings.Map(func(r rune) rune {
		if r >= 'A' && r <= 'Z' {
			r += 'a' - 'A'
		}
		return r
	}, id)
	return !strings.HasSuffix(small, ".compare") && !strings.HasSuffix(small, ".features") && !deviceName.MatchString(small)
}

// readRunFile reads one file of run id. rel is the untrusted path of the index row, and ext is
// the kind of file that the caller wants. readRunFile is the SINGLE way to a file of a run, so
// that two readers can never drift on the rule:
//   - rel must be exactly runs/<id><ext>. That leaves no way out of the store in the text of
//     the path, and it refuses the file of another run and each other kind of file.
//   - No part of it below the store folder may be a link, because a link can lead out of the
//     store or to the file of another run. The store folder itself may be one.
//   - It must be a normal file of at most 8,000,000 bytes (see readNormal).
func readRunFile(dir, id, rel, ext string) ([]byte, error) {
	if validID(id) && filepath.ToSlash(rel) != "runs/"+id+ext {
		return nil, fmt.Errorf("store path %q is refused: run %q may only open %q", rel, id, "runs/"+id+ext)
	}
	path, err := runFile(dir, id, ext)
	if err != nil {
		return nil, err
	}
	return readNormal(path, runFileLimit)
}

// runFile gives the path of one file of a run. The folder of the runs is there and is no link.
func runFile(dir, id, ext string) (string, error) {
	if !validID(id) {
		return "", fmt.Errorf("the run id %q is not allowed", id)
	}
	runs := filepath.Join(dir, "runs")
	if _, err := inspect(runs, fs.ModeDir); err != nil {
		return "", folderError{err}
	}
	return filepath.Join(runs, id+ext), nil
}

// folderError says that the folder of the runs cannot be used, and not only one file in it.
type folderError struct{ error }

func (e folderError) Error() string { return "the folder \"runs\" is not opened: " + e.error.Error() }
func (e folderError) Unwrap() error { return e.error }

// The largest size of a file of a run and of index.json, in bytes and in whole millions. A real one
// is far below that. Without a limit one damaged file could take all memory, and then no run of the
// store would open.
const (
	runFileLimit = 8_000_000
	listLimit    = 64_000_000
)

// readNormal is the only function that reads a file of the store. It opens no file that is larger
// than limit, and a file that grows after that is refused too.
func readNormal(path string, limit int64) ([]byte, error) {
	st, err := inspect(path, 0)
	if err != nil {
		return nil, err
	}
	tooLarge := fileFault(fmt.Sprintf("is larger than %d,000,000 bytes", limit/1_000_000))
	if st.Size() > limit {
		return nil, tooLarge
	}
	b, err := readFile(path, limit+1)
	if err != nil {
		return nil, err
	}
	if int64(len(b)) > limit {
		return nil, tooLarge
	}
	return b, nil
}

// readFile opens the file and reads its first bytes, not more than most. It is a variable, so that
// a test can count what is really read.
var readFile = func(path string, most int64) ([]byte, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	return io.ReadAll(io.LimitReader(f, most))
}

// fileFault says why a file or a folder of the store is not used. It goes on after the name of the
// file, and it never holds a text of the file.
type fileFault string

func (e fileFault) Error() string { return "it " + string(e) }

const (
	aLink      = fileFault("is a link, and Discern follows no link inside the store folder")
	notAFile   = fileFault("is not a normal file")
	notAFolder = fileFault("is not a normal folder")
)

// Variables, so that a test can put a system in their place that does not answer.
var lstat, readlink = os.Lstat, os.Readlink

// inspect gives an error if there is no entry of the kind want at path: 0 for a file, or
// fs.ModeDir. A link can lead out of the store, and a reader of a pipe waits without an end. If
// the system does not say what the entry is, that is an error too: nothing is opened on a guess.
func inspect(path string, want fs.FileMode) (fs.FileInfo, error) {
	st, err := lstat(path)
	if err != nil {
		return nil, err
	}
	kind := st.Mode().Type()
	if kind&fs.ModeIrregular != 0 {
		// On Windows this is each special entry that Go has no kind for. It can be a junction,
		// which is a link to a folder, or a file that a cloud folder like OneDrive keeps online,
		// which can be read like any other. Readlink knows the difference: "not found" is its
		// answer for an entry that is there and is no link.
		_, err := readlink(path)
		if err != nil && !errors.Is(err, fs.ErrNotExist) {
			return nil, err
		}
		if err == nil {
			return nil, aLink
		}
		kind &^= fs.ModeIrregular
	}
	switch {
	case kind == want:
		return st, nil
	case kind&fs.ModeSymlink != 0:
		return nil, aLink
	case want == fs.ModeDir:
		return nil, notAFolder
	}
	return nil, notAFile
}

// Filter returns entries matching q (substring search across need, category, pick, outcome, with
// no difference between small and large letters or between two ways to write an accent).
// Each function in more is asked for each entry and can find q, in its searchForm, in another place.
// Empty or whitespace-only q returns all entries unchanged.
func Filter(es []Entry, q string, more ...func(e Entry, q string) bool) []Entry {
	q = strings.TrimSpace(searchForm(q))
	if q == "" {
		return es
	}
	out := []Entry{}
	for _, e := range es {
		pick := ""
		if e.Pick != nil {
			pick = *e.Pick
		}
		hay := searchForm(e.Need + " " + e.Category + " " + pick + " " + e.Outcome)
		found := strings.Contains(hay, q)
		for _, has := range more {
			found = has(e, q) || found
		}
		if found {
			out = append(out, e)
		}
	}
	return out
}
