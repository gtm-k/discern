package store

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"math"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"slices"
	"strings"
	"testing"
	"time"
)

var fixtureDir = filepath.Join("..", "..", "evals", "features")

// fixtures reads each features file in a folder, by its name without the extension. The folder is
// listed and not repeated here, so a new file is tested without a change of a test.
func fixtures(t *testing.T, folder string, atLeast int) map[string][]byte {
	t.Helper()
	paths, err := filepath.Glob(filepath.Join(fixtureDir, folder, "*.json"))
	if err != nil || len(paths) < atLeast {
		t.Fatalf("%q lost files: %d, want %d or more (%v)", folder, len(paths), atLeast, err)
	}
	files := map[string][]byte{}
	for _, path := range paths {
		b, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		files[strings.TrimSuffix(filepath.Base(path), ".json")] = b
	}
	return files
}

func fixture(t *testing.T, name string) string {
	t.Helper()
	b, err := os.ReadFile(filepath.Join(fixtureDir, name+".json"))
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func object(t *testing.T, b []byte) map[string]any {
	t.Helper()
	var v map[string]any
	if err := json.Unmarshal(b, &v); err != nil {
		t.Fatal(err)
	}
	return v
}

// ownID is the id that stands in the file, so that only another fault can refuse the file.
func ownID(t *testing.T, b []byte) string {
	id, _ := object(t, b)["id"].(string)
	return id
}

// ownIDOf is ownID for a text that can be no JSON.
func ownIDOf(text string) string {
	var f struct{ ID any }
	_ = json.Unmarshal([]byte(text), &f)
	id, _ := f.ID.(string)
	return id
}

// Each good file is accepted, and each of its values arrives: written again it is the same file.
func TestGoodFeaturesFiles(t *testing.T) {
	for name, b := range fixtures(t, "", 58) {
		f, err := parseFeatures(b, ownID(t, b))
		if err != nil {
			t.Errorf("%s: %v", name, err)
			continue
		}
		again, err := json.Marshal(f)
		if err != nil {
			t.Fatal(err)
		}
		if !reflect.DeepEqual(object(t, again), object(t, b)) {
			t.Errorf("%s: a value is lost, got %s", name, again)
		}
	}
}

// In each bad file one rule is broken (tools/tests/features-form.test.mjs proves that). A reader
// that forgets a rule accepts its file, or it names another place.
func TestBadFeaturesFiles(t *testing.T) {
	bad := fixtures(t, "bad", 338)
	for name := range badPlaces(t) {
		if bad[name] == nil {
			t.Errorf("%s: the file is missing", name)
		}
	}
	for name, why := range onlyForNode {
		if b := bad[name]; b == nil {
			t.Errorf("%s: the file is missing", name)
		} else if f, err := parseFeatures(b, ownID(t, b)); err != nil || f == nil {
			t.Errorf("%s (%s) is in the list of the files that Go cannot refuse: got %v", name, why, err)
		}
		delete(bad, name)
	}
	for name, b := range bad {
		f, err := parseFeatures(b, ownID(t, b))
		if err == nil || f != nil {
			t.Errorf("%s is accepted", name)
			continue
		}
		want := faultOf(t, name)
		if name == "raw-43" { // it has halves of characters, and this test comes before each rule for a place
			want = "it holds a broken character at byte "
		}
		if !strings.HasPrefix(err.Error(), want) && !errors.Is(err, errNewerFormat) {
			t.Errorf("%s: got %q, want %q", name, err, want)
		}
		// The name of these files says which field must be named.
		if field, ok := strings.CutPrefix(name, "missing-"); ok && (fieldOf(err) != fieldIn(field) || !strings.HasSuffix(err.Error(), ": is missing")) {
			t.Errorf("%s: got %q", name, err)
		}
	}
}

// onlyForNode holds the bad files that only the Node tools can refuse, each with the fault in one word. In each
// of them the name of the feature in a sentence is wrong. Go does not test it, because it knows other
// letters than Node.
var onlyForNode = map[string]string{
	"cell-behind-big-letters":                  "capitals",
	"cell-behind-iphone-with-big-i":            "capital",
	"cell-behind-ldac-with-small-l":            "small",
	"cell-behind-other-feature":                "feature",
	"cell-behind-right-text-second":            "second",
	"cell-behind-small-name-with-large-letter": "capital",
}

// placesOfBadFiles gives the place that the reader names for each bad file. The names of the other
// files (missing-, null- and unknown-key-in-) say it themselves.
var placesOfBadFiles = map[string]string{
	"check.broken[0].about":               "about-unknown",
	"check.broken[0].part":                "part-with-large-letter part-without-point",
	"check.line":                          "raw-21",
	"check.rules":                         "new-run-without-rules old-run-with-rules rules-too-short rules-with-large-letters",
	"check.version":                       "old-run-saved-by-new-version old-run-with-new-version version-of-two-numbers version-with-a-letter-before version-with-text-behind",
	"confidence":                          "confidence-above-1 confidence-as-text confidence-below-0",
	"facts[0]":                            "raw-03",
	"facts[1]":                            "raw-41",
	"files.compare":                       "hash-of-comparison-too-short hash-of-comparison-with-large-letters",
	"files.report":                        "hash-too-short hash-with-large-letters",
	"format":                              "null-format",
	"heading":                             "raw-01",
	"id":                                  "id-empty id-that-ends-with-compare id-with-a-backslash id-with-a-bar-sign id-with-a-folder id-with-a-hidden-character",
	"labels[1].key":                       "label-key-p0 label-key-p2x label-key-x1",
	"labels[1].label":                     "label-unknown pick-label-twice withheld-with-pick-label",
	"labels[1].product":                   "table-product-twice",
	"labels[3].key":                       "label-key-twice",
	"labels[3].label":                     "pick-label-in-a-withheld-run",
	"labels[3].maker":                     "raw-15",
	"labels[3].product":                   "label-product-twice raw-24",
	"labels[4].label":                     "pick-label-in-a-tie",
	"need":                                "raw-12",
	"note":                                "raw-35",
	"outcome.code":                        "outcome-unknown",
	"outcome.words":                       "raw-17",
	"pick":                                "pick-null-for-policy-pick pick-other-than-label pick-without-label pick-without-policy",
	"policy":                              "policy-unknown",
	"price":                               "raw-16 withheld-with-price",
	"removed[0].product":                  "raw-25 removed-product-in-table removed-product-with-label",
	"removed[0].text":                     "raw-13",
	"sources.maker":                       "sources-maker-below-0 sources-maker-with-a-fraction",
	"sources.opened":                      "sources-opened-below-0 sources-opened-with-a-fraction",
	"sources.paid":                        "sources-paid-below-0 sources-paid-with-a-fraction",
	"sources.shown":                       "sources-shown-below-0 sources-shown-with-a-fraction",
	"sources.stated":                      "sources-stated-below-0 sources-stated-with-a-fraction",
	"state":                               "old-version-shown-as-ok old-version-shown-as-record state-ok-with-pick-part state-ok-with-record-part state-old-with-broken state-old-with-pick-part state-old-with-record-part state-record-with-pick-part state-record-without-part state-unknown state-warning-with-only-record-part state-warning-without-part",
	"table.against[0].lines[1]":           "raw-22",
	"table.against[0].rival":              "against-key-not-in-labels",
	"table.bar_key":                       "raw-42",
	"table.features":                      "table-with-no-feature",
	"table.features[0].enough":            "raw-38",
	"table.features[0].mark":              "mark-unknown",
	"table.features[1].enough":            "raw-06",
	"table.features[2].enough":            "raw-37",
	"table.key":                           "raw-34",
	"table.known":                         "raw-05",
	"table.more":                          "more-empty-with-nine-products more-empty-with-six-products more-with-five-products more-with-three-products",
	"table.products":                      "table-with-one-product",
	"table.products[0].cells[0].bar":      "cell-bar-alone cell-bar-of-21 cell-bar level-with-no-bar",
	"table.products[0].cells[0].behind":   "cell-behind-big-letters cell-behind-later cell-behind-ldac-with-small-l cell-behind-other-feature cell-behind-other-product cell-behind-right-text-second cell-behind-without-stop cell-behind",
	"table.products[0].cells[0].feature":  "cell-feature cell-of-another-feature",
	"table.products[0].cells[0].glyphs":   "cell-glyphs-20-signs cell-glyphs-22-signs cell-glyphs-mark-moved cell-glyphs-one-weak-sign cell-glyphs-other-sign cell-glyphs-shorter-fill cell-glyphs-weak-for-solid",
	"table.products[0].cells[0].level":    "cell-tag-weak level-5-maker level-5-paid level-5-search level-6 three-steps-level-5-maker three-steps-level-5-paid three-steps-level-5-search",
	"table.products[0].cells[0].strength": "cell-strength level-with-strength-none strength-of-tag-2",
	"table.products[0].cells[0].text":     "cell-tag cell-text-level cell-text-tag cell-text-word cell-text",
	"table.products[0].cells[0].word":     "cell-level cell-word-alone cell-word mixed-scales-six-in-three unknown-with-word-above unknown-with-word-below", // Go names the first cell with the other scale
	"table.products[0].cells[2].word":     "mixed-scales-three-in-six",                                                                                      // Go names the first cell with the other scale
	"table.products[0].cells[1].strength": "strength-of-tag-search",
	"table.products[0].cells[1].tag":      "level-without-tag",
	"table.products[0].cells[1].text":     "cell-tag-1-for-maker cell-tag-1-for-paid cell-tag-1-for-search cell-tag-2-for-1 cell-tag-2-for-maker cell-tag-2-for-paid cell-tag-2-for-search cell-tag-maker-for-1 cell-tag-maker-for-2 cell-tag-maker-for-search cell-tag-paid-for-1 cell-tag-paid-for-2 cell-tag-paid-for-maker cell-tag-paid-for-search cell-tag-search-for-1 cell-tag-search-for-2 cell-tag-search-for-maker cell-tag-search-for-paid",
	"table.products[0].cells[2].strength": "strength-of-tag-1",
	"table.products[0].cells[4].behind":   "cell-behind-iphone-with-big-i",
	"table.products[0].label":             "table-label-other-than-label",
	"table.products[0].limits":            "raw-43",
	"table.products[0].maker":             "table-maker-other-than-label",
	"table.products[0].price":             "raw-02 withheld-with-price-of-a-tied-product",
	"table.products[0].product":           "table-product-other-than-label",
	"table.products[1].cells":             "cell-extra cell-missing",
	"table.products[1].cells[0].bar":      "three-steps-with-bar-of-six",
	"table.products[1].cells[0].feature":  "cells-in-wrong-order",
	"table.products[1].cells[0].word":     "mixed-scales-level-4",
	"table.products[1].cells[3].strength": "strength-of-tag-maker",
	"table.products[1].limits":            "raw-14",
	"table.products[2].cells[0].level":    "level-below-0 level-with-a-fraction",
	"table.products[2].cells[1].bar":      "unknown-with-bar-0 unknown-with-bar",
	"table.products[2].cells[1].behind":   "unknown-with-text-behind",
	"table.products[2].cells[1].glyphs":   "unknown-with-glyphs-of-level-0",
	"table.products[2].cells[1].strength": "unknown-with-strength",
	"table.products[2].cells[1].tag":      "unknown-with-tag",
	"table.products[2].cells[1].text":     "unknown-with-text-of-another-word unknown-with-text-of-level-0-alone unknown-with-text-of-level-0",
	"table.products[2].cells[1].word":     "unknown-level-0 unknown-with-another-word unknown-with-word-good unknown-with-word-great unknown-with-word-meets unknown-with-word-of-a-level-alone unknown-with-word-of-a-level unknown-with-word-poor unknown-with-word-weak",
	"table.products[2].cells[2].glyphs":   "cell-glyphs-solid-for-weak",
	"table.products[2].cells[2].strength": "strength-of-tag-paid",
	"table.products[2].cells[2].tag":      "tag-unknown",
	"table.products[2].cells[2].text":     "cell-tag-maker-for-paid",
	"table.products[2].key":               "product-key-not-in-labels table-key-twice",
	"table.products[2].limits":            "raw-39",
	"table.products[2].price":             "raw-40 withheld-with-price-of-a-product-not-recommended",
	"withheld":                            "shown-for-failed shown-for-insufficient shown-for-none shown-for-unmatched withheld-for-pick withheld-for-tie withheld-with-policy-pick",
}

// badPlaces turns the table around: the place by the name of the file.
func badPlaces(t *testing.T) map[string]string {
	t.Helper()
	places := map[string]string{}
	for place, names := range placesOfBadFiles {
		for _, name := range strings.Fields(names) {
			if places[name] != "" {
				t.Fatalf("%s stands two times in the table", name)
			}
			places[name] = place
		}
	}
	return places
}

// faultOf gives the first words of the fault in a bad file: the place, and the rule if the name of
// the file says it.
func faultOf(t *testing.T, name string) string {
	t.Helper()
	if place := badPlaces(t)[name]; place != "" {
		return place + ": "
	}
	for prefix, rule := range map[string]string{
		"missing-": "is missing", "null-": "must not be null", "unknown-key-in-": "has a field that Discern does not write",
	} {
		if field, ok := strings.CutPrefix(name, prefix); ok {
			// The changes stand in the first entry of each list, but for the files with a described field.
			if _, described := describedFields[field]; !described {
				return dotted(field) + ": " + rule
			}
			return ""
		}
	}
	if name != "format-2" {
		t.Errorf("%s: say in placesOfBadFiles which place is wrong in this file", name)
	}
	return ""
}

// dotted turns "table-products-item-key" into "table.products[0].key".
func dotted(field string) string {
	return strings.ReplaceAll(strings.ReplaceAll(field, "-item", "[0]"), "-", ".")
}

var (
	place = regexp.MustCompile(`^([^:]*): `)
	index = regexp.MustCompile(`\[\d+\]`)
)

// fieldOf turns the place in an error into the form that the names of the bad files have.
func fieldOf(err error) string {
	m := place.FindStringSubmatch(err.Error())
	if m == nil {
		return ""
	}
	return strings.ReplaceAll(index.ReplaceAllString(m[1], "-item"), ".", "-")
}

// These bad files are made from another good file, and their names say where in it the field stands.
var describedFields = map[string]string{
	"broken":                       "check-broken",
	"rules-of-an-old-run":          "check-rules",
	"labels-of-an-untested-record": "labels",
	"product-in-labels":            "labels-item-product",
	"maker-in-labels":              "labels-item-maker",
	"label-in-labels":              "labels-item-label",
	"label-in-the-table":           "table-products-item-label",
	"pick-of-a-tie":                "pick",
	"level-of-an-unknown-answer":   "table-products-item-cells-item-level",
	"bar-of-an-unknown-answer":     "table-products-item-cells-item-bar",
	"tag-of-an-unknown-answer":     "table-products-item-cells-item-tag",
}

// fieldIn gives the field that the name of a bad file stands for.
func fieldIn(name string) string {
	if field, ok := describedFields[name]; ok {
		return field
	}
	return name
}

// A field that stands two times gives two answers: a reader can take the first one or the last one. Here this
// happens to each field of a file, one after the other, and each value is right, so no other rule is broken.
func TestFieldThatStandsTwoTimes(t *testing.T) {
	const again = " again"
	seen := map[string]bool{}
	for _, name := range []string{"pick-four", "recalled-pick"} {
		text := []byte(fixture(t, name))
		id, file := ownID(t, text), object(t, text)
		var walk func(v any, place string)
		walk = func(v any, place string) {
			if list, ok := v.([]any); ok {
				for i, item := range list {
					walk(item, fmt.Sprintf("%s[%d]", place, i))
				}
			}
			fields, _ := v.(map[string]any)
			for _, field := range slices.Collect(maps.Keys(fields)) {
				at := strings.TrimPrefix(place+"."+field, ".")
				seen[index.ReplaceAllString(at, "[]")] = true
				fields[field+again] = fields[field]
				b, err := json.Marshal(file)
				if err != nil {
					t.Fatal(err)
				}
				delete(fields, field+again)
				b = bytes.Replace(b, []byte(field+again+`":`), []byte(field+`":`), 1)
				if f, err := parseFeatures(b, id); f != nil || err == nil || err.Error() != at+": stands there two times" {
					t.Errorf("%s, %s: got %v", name, at, err)
				}
				walk(fields[field], at)
			}
		}
		walk(file, "")
	}
	if len(seen) < 70 {
		t.Errorf("only %d fields: %v", len(seen), slices.Sorted(maps.Keys(seen)))
	}
}

// encoding/json reads null as an empty text, a zero or a false, and says nothing.
func TestNullIsNoValue(t *testing.T) {
	seen := 0
	for name, b := range fixtures(t, "bad", 338) {
		field, ok := strings.CutPrefix(name, "null-")
		if !ok || field == "format" { // the value of this field is no number of a format, whatever it is
			continue
		}
		seen++
		if err := json.Unmarshal(b, new(Features)); err != nil {
			t.Errorf("%s: precondition: encoding/json must accept it, got %v", name, err)
		}
		if _, err := parseFeatures(b, ownID(t, b)); err == nil || fieldOf(err) != fieldIn(field) || !strings.HasSuffix(err.Error(), ": must not be null") {
			t.Errorf("%s: want an error that names the field and the null, got %v", name, err)
		}
	}
	if seen < 60 {
		t.Errorf("only %d files with a null", seen)
	}
}

func TestFeaturesFileFieldByField(t *testing.T) {
	text := fixture(t, "pick-four")
	f, err := parseFeatures([]byte(text), "20261224T101500Z-quiet-headphones")
	if err != nil {
		t.Fatal(err)
	}
	for name, c := range map[string][2]any{
		"format":        {f.Format, Whole(1)},
		"id":            {f.ID, "20261224T101500Z-quiet-headphones"},
		"need":          {f.Need, "Quiet headphones for long train rides"},
		"state":         {f.State, "ok"},
		"files.report":  {f.Files.Report, "c325906f5c07fb5809f13b7622f9fa83aeb06aa1e303065e4dfa91be228e4e9a"},
		"files.compare": {*f.Files.Compare, "db229daa8cfc2b6a17b6b5bf055b08f8300d77cec773d8ba7ee136a1a7c5ec55"},
		"check":         {f.Check, Check{Version: "0.3.0", Rules: "1a2b3c4d", Line: "Check: no broken rule.", Broken: []BrokenPart{}}},
		"outcome":       {f.Outcome, Outcome{Code: "RECOMMEND_WITH_CAVEATS", Words: "Recommended with caveats"}},
		"policy":        {f.Policy, "pick"},
		"withheld":      {f.Withheld, false},
		"pick":          {*f.Pick, "Alder Quiet 5"},
		"confidence":    {*f.Confidence, 0.7},
		"heading":       {f.Heading, "Pick: Alder Quiet 5 by Alder"},
		"labels":        {len(f.Labels), 5},
		"labels[1]":     {f.Labels[1], Label{Key: "p2", Product: "Birch Hush", Maker: "Birch", Label: "runner-up"}},
		"facts":         {len(f.Facts), 8},
		"facts[3]":      {f.Facts[3], "Newest page about the pick: 2026-08-02."},
		"sources":       {*f.Sources, SourceCounts{Shown: 3, Opened: 2, Stated: 4, Paid: 1, Maker: 0}},
		"price":         {*f.Price, "198 USD at Shop B (verify at checkout)"},
		"table.known":   {f.Table.Known, "We know 15 of 20 answers. 1 of them rests on a search result only."},
		"table.bar_key": {strings.HasPrefix(f.Table.BarKey, "█ rests on independent pages"), true},
		"table.key":     {strings.HasPrefix(f.Table.Key, "[2+] two or more"), true},
		"table.more":    {f.Table.More, ""},
		"features":      {len(f.Table.Features), 5},
		"features[0]":   {f.Table.Features[0], Feature{Name: "Noise cancelling", Mark: "must", Enough: "20 dB or more against steady engine noise"}},
		"products":      {len(f.Table.Products), 4},
		"product":       {[]string{f.Table.Products[2].Key, f.Table.Products[2].Product, f.Table.Products[2].Maker, f.Table.Products[2].Label, f.Table.Products[2].Limits, f.Table.Products[2].Price}, []string{"p4", "Cedar Calm Pro", "Cedar", "runner-up", "1 not known", "not found"}},
		"against[0]":    {f.Table.Against[0].Rival, "p2"},
		"removed[0]":    {[]string{f.Removed[0].Product, f.Removed[0].Text[:21]}, []string{"Elm One", "Removed for a recall."}},
		"confirmed":     {f.Removed[0].Confirmed == nil, true},
		"note":          {f.Note, ""},
	} {
		if !reflect.DeepEqual(c[0], c[1]) {
			t.Errorf("%s: got %#v, want %#v", name, c[0], c[1])
		}
	}
	level, bar := Whole(5), Whole(20)
	want := Cell{Feature: "Noise cancelling", Level: &level, Word: "great", Tag: "2+", Text: "5 great [2+]", Bar: &bar, Strength: "solid",
		Glyphs: "████████████│████████",
		Behind: "Alder Quiet 5, noise cancelling: 5 great [2+]. \"Cut engine noise by 34 dB.\" site-a.example, 2026-08-02, opened. site-b.example, 2026-07-19, opened."}
	if got := f.Table.Products[0].Cells[0]; !reflect.DeepEqual(got, want) {
		t.Errorf("the first cell: got %+v", got)
	}
	// Cedar Calm Pro: battery life is not known, and folds small has the level 0.
	unknown, none := f.Table.Products[2].Cells[1], f.Table.Products[2].Cells[3]
	if unknown.Level != nil || unknown.Bar != nil || none.Level == nil || *none.Level != 0 || none.Bar == nil || *none.Bar != 0 {
		t.Errorf("not known and level 0 must differ: %+v and %+v", unknown, none)
	}
}

// Files that are no whole features file, or that another reader could take for another one.
func TestDamagedFeaturesFiles(t *testing.T) {
	tie := strings.TrimSpace(fixture(t, "tie"))
	id := ownID(t, []byte(tie))
	if _, err := parseFeatures([]byte(tie), id); err != nil {
		t.Fatal(err)
	}
	change := func(old, now string) string {
		if !strings.Contains(tie, old) {
			t.Fatalf("the file has no %s", old)
		}
		return strings.Replace(tie, old, now, 1)
	}
	deep := strings.Repeat("[", 9000) + strings.Repeat("]", 9000)
	cases := map[string]string{
		"an empty object":           "{}",
		"null":                      "null",
		"a list":                    "[" + tie + "]",
		"nothing":                   "",
		"a second value":            tie + tie,
		"text behind it":            tie + " x",
		"Level beside a null level": change(`"level": null`, `"level": null, "Level": 5`),
		"level two times":           change(`"level": null`, `"level": 5, "level": null`),
		"State beside state":        change(`"state"`, `"State": "ok", "state"`),
		"a level as text":           change(`"level": 5`, `"level": "5"`),
		"a list in place of a text": change(`"note": ""`, `"note": `+deep),
		"very deep":                 strings.Repeat("[", 20000),
		"no true or false":          change(`"withheld": false`, `"withheld": 0`),
		"a middle dot of Greek":     change(`"note": ""`, `"note": "\u0387\u0387"`),
		"format 0":                  change(`"format": 1`, `"format": 0`),
		"format 1.5":                change(`"format": 1`, `"format": 1.5`),
		"format as text":            change(`"format": 1`, `"format": "2"`),
	}
	for at := 1; at < len(tie); at += 97 {
		cases["cut after "+tie[max(0, at-20):at]] = tie[:at]
	}
	for name, text := range cases {
		if f, err := parseFeatures([]byte(text), id); err == nil || f != nil || errors.Is(err, errNewerFormat) {
			t.Errorf("%s: got %v", name, err)
		}
	}
	// Two rules that another rule covers in a run with a table: a key that stands two times, and a
	// second product with the label pick, if the field pick names that one.
	light := fixture(t, "light-run")
	second := strings.Replace(light, `"label": "runner-up"`, `"label": "pick"`, 1)
	for name, c := range map[string][2]string{
		"a key two times": {light, strings.Replace(light, `"key": "p2"`, `"key": "p1"`, 1)},
		"the second pick": {second, strings.Replace(second, `"pick": "Aspen Link 1 m"`, `"pick": `+secondProduct(t, light), 1)},
	} {
		if c[0] == c[1] || second == light {
			t.Fatalf("precondition, %s: the file did not change", name)
		}
		if f, err := parseFeatures([]byte(c[1]), ownID(t, []byte(light))); err == nil || f != nil {
			t.Errorf("%s is accepted", name)
		}
	}
	if f, err := parseFeatures([]byte(tie), "another-run"); err == nil || f != nil {
		t.Error("the file of another run is accepted")
	}
}

func secondProduct(t *testing.T, text string) string {
	t.Helper()
	b, err := json.Marshal(object(t, []byte(text))["labels"].([]any)[1].(map[string]any)["product"])
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

// changed gives a good file after a change.
func changed(t *testing.T, name string, change func(f map[string]any)) (string, []byte) {
	t.Helper()
	f := object(t, []byte(fixture(t, name)))
	change(f)
	b, err := json.Marshal(f)
	if err != nil {
		t.Fatal(err)
	}
	return ownID(t, b), b
}

// firstCell gives one product of the table and its first cell.
func firstCell(f map[string]any, product int) (p, cell map[string]any) {
	p = f["table"].(map[string]any)["products"].([]any)[product].(map[string]any)
	return p, p["cells"].([]any)[0].(map[string]any)
}

func setAll(v map[string]any, fields map[string]any) {
	for name, value := range fields {
		v[name] = value
	}
}

// The bad files of the folder leave some halves of a rule open, because a second rule refuses the
// same file. In each bad case here only one rule is broken. Each good case is at the edge of one.
func TestRulesOneByOne(t *testing.T) {
	bar := func(sign string, n int) string {
		cells := []rune(strings.Repeat(sign, n) + strings.Repeat("░", 20-n))
		return string(cells[:12]) + "│" + string(cells[12:])
	}
	type ruleCase struct {
		name, file string
		good       bool
		change     func(f map[string]any)
	}
	cases := []ruleCase{
		{"confidence 0", "tie", true, func(f map[string]any) { f["confidence"] = 0 }},
		{"confidence 1", "tie", true, func(f map[string]any) { f["confidence"] = 1 }},
		{"two middle dots in a text", "tie", false, func(f map[string]any) { f["note"] = "a ·· b" }},
		{"a level with no bar", "tie", false, func(f map[string]any) { _, c := firstCell(f, 0); c["bar"] = nil }},
		{"a level with an empty tag", "smallest-table", false, func(f map[string]any) {
			_, c := firstCell(f, 0)
			setAll(c, map[string]any{"tag": "", "text": "4 good []", "strength": "", "glyphs": bar("▒", 16), "behind": "Yarrow Breeze, quiet at night: 4 good []."})
		}},
		{"a product with no name whose key is not in labels", "smallest-table", false, func(f map[string]any) {
			p, c := firstCell(f, 1)
			setAll(p, map[string]any{"key": "p9", "product": "", "maker": "", "label": ""})
			c["behind"] = ", quiet at night: 3 meets [1]."
		}},
	}
	// Each level with each word. The second cell of the table fits both scales, so here are also a
	// table with only "above" and one with only "below".
	six, sixBars := []string{"none", "poor", "weak", "meets", "good", "great"}, []int{0, 4, 8, 12, 16, 20}
	three, threeBars := []string{"below", "below", "below", "meets", "above", "above"}, []int{6, 6, 6, 12, 20, 20}
	for level := range 6 {
		for _, word := range append([]string{"below", "above"}, six...) {
			n := sixBars[level]
			if word == "below" || word == "above" {
				n = threeBars[level]
			}
			text := fmt.Sprintf("%d %s [1]", level, word)
			cases = append(cases, ruleCase{text, "smallest-table", word == six[level] || word == three[level], func(f map[string]any) {
				_, c := firstCell(f, 0)
				setAll(c, map[string]any{"level": level, "word": word, "text": text, "bar": n, "glyphs": bar("█", n), "behind": "Yarrow Breeze, quiet at night: " + text + "."})
			}})
		}
	}
	for _, label := range []string{"", "tied", "runner-up", "not recommended"} {
		cases = append(cases, ruleCase{"a removed product with the label \"" + label + "\"", "light-run", label == "", func(f map[string]any) {
			l := f["labels"].([]any)[1].(map[string]any)
			l["label"] = label
			f["removed"] = []any{map[string]any{"product": l["product"], "text": "Removed.", "confirmed": true}}
		}})
	}
	for _, c := range cases {
		id, b := changed(t, c.file, c.change)
		if _, err := parseFeatures(b, id); (err == nil) != c.good {
			t.Errorf("%s: want good = %v, got %v", c.name, c.good, err)
		}
	}
}

// Load reads the features file of each run before the first screen. So the work must grow with the
// size of a file and not with its square, also for a file that nobody can get from Discern. With the square
// each of these files needs many minutes, so the limit finds that also on a busy computer.
func TestLongFeaturesFileIsTestedFast(t *testing.T) {
	quick := func(name string, work func() error) {
		t.Helper()
		start := time.Now()
		err := work()
		if took := time.Since(start); err != nil || took > time.Minute {
			t.Errorf("%s: got %v after %v, want no error in less than a minute", name, err, took)
		}
	}
	quick("a sentence that holds nearly the answer many times", func() error {
		text := strings.Repeat(": ", 500_000) + "? not found"
		c := Cell{Text: text, Behind: "Alder, " + strings.Repeat(": ", 3_000_000) + text + "."}
		return c.validateBehind("Alder")
	})
	var f Features
	if err := json.Unmarshal([]byte(fixture(t, "light-run")), &f); err != nil {
		t.Fatal(err)
	}
	for i := range 1_000_000 {
		f.Labels = append(f.Labels, Label{Key: fmt.Sprintf("p%d", i+10), Product: fmt.Sprintf("Label %d", i)})
		f.Removed = append(f.Removed, Removed{Product: fmt.Sprintf("Removed %d", i)})
	}
	quick("many labels and many removed products", f.validate)
}

// The format is read before each other rule, because a later version can change all of them.
func TestNewerFormatIsNamed(t *testing.T) {
	deep := strings.Repeat("[", 20000) + strings.Repeat("]", 20000)
	deepest := strings.Repeat(`{"x":[`, 1_000_000) + strings.Repeat("]}", 1_000_000)
	for _, text := range []string{
		fixture(t, "bad/format-2"), `{"format": 2}`, `{"format": 17, "id": 5, "state": null, "bars": [1]}`,
		// Nothing else in the file can change the answer.
		`{"format":2,"newCounter":1e400}`, `{"newCounter":-1e400,"format":2}`, `{"x":` + deep + `,"format":2}`, `{"format":2,"x":` + deep + `}`, `{"x":` + deepest + `,"format":2}`,
		`{"x":{"format":1},"y":["format",1],"z":"\"format\":1","format":2}`, `{"need":"\ud800","format":2}`, `{"\udc00":1,"format":2}`,
		`{"FORMAT":1,"format":2,"Format":[]}`, `{"id":"a","id":"b","format":2}`, `{"\u0066ormat":2}`,
		`{"need":"format","format":2}`, `{"x":"}","format":2}`, `{"x":"{[","format":2}`, `{"x":"\\","format":2}`, `{"x":{},"y":[],"format":2}`,
		"\r\n{ \"format\"\t:\n2\r\n}\n",
		// Each row of digits that does not begin with 0. No number is made of it, so it can be of any size.
		`{"format":9}`, `{"format":10}`, `{"format":11}`, `{"format":9007199254740993}`, `{"format":` + strings.Repeat("1", 100_000) + `}`,
	} {
		if _, err := parseFeatures([]byte(text), "a"); !errors.Is(err, errNewerFormat) {
			t.Errorf("%.40s: got %v", text, err)
		}
	}
	// Each other text is a damaged file. In all but the first group it is the text of the field format that says
	// so, also beside a fault that a rule of format 1 would find.
	for _, text := range []string{
		`{"format":1}`, `{"x":{"format":2}}`, `{"FORMAT":2}`, `{"Format":2}`, `["format",2]`, `["format":2]`, `["format":2,1]`, `{"`, `{"\`, `{"format`, `{"format"`, `{"x":"format"}`,
		`"format":2`, `2`, ``, `{"x":"format\":2`, `{"format\\":2}`, `{"format":+2}`, `{"format":02}`, `{"format":0x2}`, `{"format":2x}`, `{"format":}`, `{"format":`,
		`{"format":2,"format":1}`, `{"format":1,"format":2}`, `{"format":2,"format":2}`, // two answers are none
	} {
		if f, err := parseFeatures([]byte(text), "a"); err == nil || f != nil || errors.Is(err, errNewerFormat) {
			t.Errorf("%.40s: got %v", text, err)
		}
	}
	for _, value := range []string{
		"0", "-0", "-1", "-2", "00000", "1.0", "1e0", "10e-1", "0.1E+1", "2.0", "2.000", "2e0", "2E0", "20e-1", "0.02E2", "1e+21", "1e400", "1e99999999999999999999", "1.5", "2.5",
		"2.0000000000000001", "9007199254740993.5", "2e-400", "1.0000000000000001", `"1"`, `"2"`, "null", "true", "false", "[2]", "[1]", "[]", "{}", `{"format":2}`,
	} {
		for _, text := range []string{
			`{"format":` + value + `}`, "{\t\"format\" : " + value + "\r\n}", `{"need":"\ud800","format":` + value + `}`, `{"format":` + value + `,"id":5,"id":6}`,
			strings.Replace(fixture(t, "tie"), `"format": 1`, `"format": `+value, 1),
		} {
			want := "format: holds a value that Discern does not write"
			if value == "00000" { // this one is no JSON
				want = ""
			}
			if f, err := parseFeatures([]byte(text), ownIDOf(text)); err == nil || f != nil || want != "" && err.Error() != want {
				t.Errorf("%.60s: got %v, want %q", text, err, want)
			}
		}
	}
	// A file of format 1 stays right, wherever the field stands.
	b := []byte(strings.Replace(fixture(t, "tie"), `"format": 1,`, "", 1))
	last := strings.TrimSuffix(strings.TrimSpace(string(b)), "}") + `,"format":1}`
	if _, err := parseFeatures([]byte(last), ownID(t, b)); err != nil {
		t.Errorf("the field format at the end: %v", err)
	}
}

// encoding/json makes U+FFFD of each byte that is no UTF-8 and of one half of a surrogate pair, and
// says nothing. So a damaged file would show as a good one.
func TestBrokenCharacters(t *testing.T) {
	tie := fixture(t, "tie")
	const need = "Reading lamp for a desk"
	if !strings.Contains(tie, need) {
		t.Fatalf("the file has no %s", need)
	}
	for text, good := range map[string]bool{
		"a\xffb": false, "a\xc3": false, "\xed\xa0\x80": false, "\xc0\xaf": false,
		`a\ud800`: false, `\uDBFFb`: false, `\udc00`: false, `\udc00\ud800`: false, `\ud800\ud800\udc00`: false, `\\\ud800`: false,
		`\ud800\n`: false, `\ud83d\\ude00`: false, `\uD800\u0041`: false, `\ud83dXude00`: false, `\ud83d\nde00`: false,
		"a\ufffdb": true, `a\ufffdb`: true, `\uFFFD`: true, `\ud83d\ude00`: true, `\uD83D\uDE00`: true, "\U0001f600": true,
		`\"d800`: true, `\\ud800`: true, `\\\\udc00`: true, `\"\u00e9\ud7ff\ue000`: true,
	} {
		f, err := parseFeatures([]byte(strings.Replace(tie, need, text, 1)), ownID(t, []byte(tie)))
		if (err == nil) != good {
			t.Errorf("%+q: want good = %v, got %v", text, good, err)
		}
		if good && err == nil && strings.Contains(strings.ToLower(text), "fffd") && !strings.Contains(f.Need, "\ufffd") {
			t.Errorf("%+q: the sign is lost: %+q", text, f.Need)
		}
	}
	// The name of a field can hold them too.
	if _, err := parseFeatures([]byte(strings.Replace(tie, `"need"`, `"need\ud800"`, 1)), ownID(t, []byte(tie))); err == nil {
		t.Error("a broken name of a field is accepted")
	}
}

// Each value of the wrong kind is named with its place, and nothing of it reaches the fields.
func TestKindOfEachValue(t *testing.T) {
	file := object(t, []byte(fixture(t, "pick-four")))
	file["files"].(map[string]any)["compare"] = strings.Repeat("0", 64)
	id, values := file["id"].(string), []any{"a", 7.0, true, map[string]any{}, []any{}, nil}
	mayBeNull := " pick confidence sources price table files.compare table.products[0].cells[0].level table.products[0].cells[0].bar "
	tested := 0
	var walk func(value any, place string, set func(any))
	walk = func(value any, place string, set func(any)) {
		for _, other := range values {
			want := place + ": has a value of the wrong kind"
			if other == nil {
				want = place + ": must not be null"
			}
			if place == "format" {
				want = "format: holds a value that Discern does not write"
			}
			if value == nil || reflect.TypeOf(other) == reflect.TypeOf(value) || other == nil && strings.Contains(mayBeNull, " "+place+" ") {
				continue
			}
			set(other)
			b, err := json.Marshal(file)
			if err != nil {
				t.Fatal(err)
			}
			if f, err := parseFeatures(b, id); f != nil || err == nil || err.Error() != want {
				t.Errorf("%s = %v: got %v, want %q", place, other, err, want)
			}
			tested++
		}
		set(value)
		switch v := value.(type) {
		case map[string]any:
			for name, inner := range v {
				walk(inner, place+"."+name, func(now any) { v[name] = now })
			}
		case []any:
			for i, inner := range v[:min(len(v), 1)] {
				walk(inner, fmt.Sprintf("%s[%d]", place, i), func(now any) { v[i] = now })
			}
		}
	}
	for name, value := range file {
		walk(value, name, func(now any) { file[name] = now })
	}
	if tested < 250 {
		t.Errorf("only %d values were tested", tested)
	}
}

// The numbers of the sources are whole numbers of any size, as JSON.stringify writes them.
func TestSourceCounts(t *testing.T) {
	b, err := os.ReadFile(filepath.Join("..", "..", "evals", "reader", "features-by-node.json"))
	if err != nil {
		t.Fatal(err)
	}
	f, err := parseFeatures(b, ownID(t, b))
	if err != nil {
		t.Fatalf("a file that Node writes is refused: %v", err)
	}
	if want := (SourceCounts{Shown: 0, Opened: 1000000, Stated: 1e21, Paid: 123456789012345680000, Maker: 1.5e300}); *f.Sources != want {
		t.Errorf("got %v, want %v", *f.Sources, want)
	}
	if !strings.HasSuffix(f.Need, " \ufffd") {
		t.Errorf("U+FFFD is lost: %+q", f.Need)
	}
	// The facts of this file hold the same numbers as Node prints them.
	for i, count := range []Whole{f.Sources.Shown, f.Sources.Opened, f.Sources.Stated, f.Sources.Paid, f.Sources.Maker} {
		if got := fmt.Sprint(count); got != f.Facts[i] {
			t.Errorf("got the text %s, want %s", got, f.Facts[i])
		}
	}
}

// Node writes each number in one form. Another form of the same number, and a number that only comes near to
// one, was not written by Discern. So Go never has to say which value Node would read.
func TestNumbersHaveTheFormOfNode(t *testing.T) {
	const form, whole, size = "holds a number in a form that Discern does not write", "is no whole number of 0 or more", "is out of range"
	small := "0." + strings.Repeat("0", 99_999) + "5e100000" // Node reads 5, and Go alone reads 0
	text := fixture(t, "pick-four")
	want, err := parseFeatures([]byte(text), ownID(t, []byte(text)))
	if err != nil {
		t.Fatal(err)
	}
	for field, faults := range map[string]map[string]string{
		`"level": 5`: {
			form:  "5.0 5.000 5e0 50e-1 0.5e1 5E0 5.0000000000000001 4.99999999999999999999 -0 0.0 0e7 1e-400 -1e-400 1e400 -1e400 1e21 1e300 " + small,
			whole: "4.5 -5 0.1 5e-324 -1.5", size: "6 1e+300 100000000000000000000",
		},
		`"level": 0`: {form: "0.0 -0 -0.0 0e0 0e7 0e-99999999999999999999 1e-400 -1e-400 0.00000001 " + small, whole: "0.1 -1 1e-8"},
		`"bar": 20`:  {form: "20.0 2e1 200E-1 20.000000000000000001 1e300", whole: "19.5 -20", "does not fit the level": "0 19 1e+300"},
		`"confidence": 0.7`: {
			form: "0.70 7e-1 0.7000000000000000001 0.69999999999999999 .7e0 1.0 1e0 0.0 -0 1e-7000 1e400 -1e400 0.0000001 1E-7 1e-07 1e-400 70e-2 " + small,
			size: "1.0000000000000002 -0.1 -1e-7 7 1e+21 -5e-324",
		},
		`"stated": 4`: {form: "4.0 1e21 1E+21 1.5e300 9007199254740993 1e99999999999999999999 100000000000000000000.5 " + strings.Repeat("9", 100_000), whole: "-1 0.5 -1e+21"},
	} {
		if !strings.Contains(text, field) {
			t.Fatalf("the file has no %s", field)
		}
		name, _, _ := strings.Cut(strings.Trim(field, "\""), "\"")
		for says, numbers := range faults {
			for _, number := range strings.Fields(numbers) {
				if number[0] == '.' {
					continue // no JSON
				}
				f, err := parseFeatures([]byte(strings.Replace(text, field, `"`+name+`": `+number, 1)), want.ID)
				if err == nil || f != nil || !strings.HasSuffix(err.Error(), name+": "+says) {
					t.Errorf("%s as %.40s: got %v, want %q", field, number, err, says)
				}
			}
		}
	}
	// The value that the program keeps is the one of the text that was tested.
	for number, value := range map[string]float64{
		"0": 0, "1": 1, "0.7": 0.7, "0.625": 0.625, "0.1": 0.1, "0.30000000000000004": 0.30000000000000004, "0.000001": 0.000001, "1e-7": 1e-7, "1.5e-10": 1.5e-10, "5e-324": 5e-324,
	} {
		f, err := parseFeatures([]byte(strings.Replace(text, `"confidence": 0.7`, `"confidence": `+number, 1)), want.ID)
		if err != nil || *f.Confidence != value {
			t.Errorf("confidence %s: got %v, %v", number, f, err)
		}
	}
	for number, value := range map[string]Whole{
		"0": 0, "7": 7, "9007199254740992": 1 << 53, "123456789012345680000": 123456789012345680000, "1e+21": 1e21, "1.5e+300": 1.5e300, "1.7976931348623157e+308": math.MaxFloat64,
	} {
		f, err := parseFeatures([]byte(strings.Replace(text, `"stated": 4`, `"stated": `+number, 1)), want.ID)
		if err != nil || f.Sources.Stated != value || fmt.Sprint(f.Sources.Stated) != number {
			t.Errorf("stated %s: got %v, %v", number, f, err)
		}
	}
}

// The reader has its own test for the form of JSON, because the one of encoding/json has a limit for
// the depth. Both must give the same answer.
func TestFormOfJSON(t *testing.T) {
	same := func(text string) {
		err := testJSON([]byte(text))
		if (err == nil) != json.Valid([]byte(text)) {
			t.Errorf("%.80q: got %v, and encoding/json says valid = %v", text, err, err != nil)
		}
	}
	// Each row of up to six parts.
	parts := []string{"{", "}", "[", "]", ",", ":", `"a"`, "1"}
	rows := []string{""}
	for range 6 {
		var longer []string
		for _, row := range rows {
			for _, part := range parts {
				longer = append(longer, row+part)
			}
		}
		for _, row := range longer {
			same(row)
		}
		rows = longer
	}
	// Each change of one sign in a file that has every kind of value.
	const whole = "\t{ \"a\" : [ -1.5e+3 , true,false ,null, {}, [ ] ], \"b\\u00e9\\n\": { \"a\": \"x\\\"y\" } }\r\n"
	same(whole)
	for at := range whole {
		same(whole[:at] + whole[at+1:])
		for _, sign := range "{}[],:\"\\ \n\x00\x01019.-+eEtfnu/x\ufeff" {
			same(whole[:at] + string(sign) + whole[at:])
			same(whole[:at] + string(sign) + whole[at+1:])
		}
	}
}

// The types and their tags say the same as the schema, so that the two sides cannot drift apart.
func TestFeaturesTypesAreTheSchema(t *testing.T) {
	b, err := os.ReadFile(filepath.Join("..", "..", "schemas", "store-features.schema.json"))
	if err != nil {
		t.Fatal(err)
	}
	// validate tests these fields exactly, so they need no list and no pattern.
	exact := []string{"format", "id", "word", "text", "bar", "strength", "glyphs"}
	var walk func(schema map[string]any, typ reflect.Type, tag reflect.StructTag, at string)
	walk = func(schema map[string]any, typ reflect.Type, tag reflect.StructTag, at string) {
		words, _ := schema["enum"].([]any)
		types, ok := schema["type"].([]any)
		if !ok {
			types = []any{schema["type"]}
		}
		if null := slices.Contains(types, "null") || slices.Contains(words, any(nil)); null != (typ.Kind() == reflect.Pointer) {
			t.Errorf("%s: null is allowed = %v in the schema and not in the type", at, null)
		}
		if typ.Kind() == reflect.Pointer {
			typ = typ.Elem()
		}
		name := tag.Get("json")
		if pattern, ok := schema["pattern"].(string); ok && !slices.Contains(exact, name) {
			if form := forms[tag.Get("form")]; form == nil || form.String() != pattern {
				t.Errorf("%s: the schema has the pattern %s, the type has %v", at, pattern, form)
			}
		}
		if words != nil && !slices.Contains(exact, name) {
			var want []string
			for _, w := range words {
				want = append(want, w.(string))
			}
			if one, ok := tag.Lookup("one"); !ok || one != strings.Join(want, ",") {
				t.Errorf("%s: the schema has the words %q, the type has %q", at, want, one)
			}
		}
		if properties, ok := schema["properties"].(map[string]any); ok {
			if typ.Kind() != reflect.Struct || typ.NumField() != len(properties) {
				t.Fatalf("%s: the schema has %d fields, the type is %v", at, len(properties), typ)
			}
			for i := range typ.NumField() {
				f := typ.Field(i)
				inside, ok := properties[f.Tag.Get("json")].(map[string]any)
				if !ok {
					t.Fatalf("%s: the schema has no field %q", at, f.Tag.Get("json"))
				}
				walk(inside, f.Type, f.Tag, at+"."+f.Tag.Get("json"))
			}
		}
		if items, ok := schema["items"].(map[string]any); ok {
			walk(items, typ.Elem(), tag, at+"[]")
		}
	}
	walk(object(t, b), reflect.TypeOf(Features{}), "", "file")
}

// The sentence of a cell begins with the product, and the answer stands behind the feature. Only Node tests the
// name of the feature.
func TestSentenceOfACell(t *testing.T) {
	marks := func(sign string, n int) string { return strings.Repeat(sign, n) }
	const known, unknown = "5 great [2+]", "? not found"
	for _, c := range []struct {
		answer, behind string
		good           bool
	}{
		{known, "Alder, noise: 5 great [2+]. Quiet.", true},
		{known, "Alder, Noise: 5 great [2+].", true},
		{known, "Alder, a: 5 great [2+]. b: 5 great [2+]. Quiet.", true}, // only Node knows which one is behind the name
		{known, "Alder, : 5 great [2+].", true},
		{unknown, "Alder, noise: ? not found.", true},
		{unknown, "Alder, A: ? not found. B: ? not found.", true},
		{unknown, "Alder, i\u1add\u0307: ? not found.", true}, // the mark is newer than the tables of Go
		{unknown, "Alder, a" + marks("\u0331", 40) + ": ? not found.", true},
		{unknown, "Alder, \U00010d78a: ? not found.", true},
		{known, "", false},
		{known, "Alder", false},
		{known, "Alder, ", false},
		{known, "Birch, noise: 5 great [2+].", false},
		{known, "Alder Two, noise: 5 great [2+].", false},
		{known, "alder, noise: 5 great [2+].", false},
		{known, " Alder, noise: 5 great [2+].", false},
		{known, "noise: 5 great [2+]. Alder, noise", false},
		{known, "Alder, noise: 5 great [2+]", false},
		{known, "Alder, noise 5 great [2+].", false},
		{known, "Alder, noise:5 great [2+].", false},
		{known, "Alder, noise: 5 great [1].", false},
		{known, "Alder, noise: 5 Great [2+].", false},
		{known, "Alder: 5 great [2+].", false},
		{unknown, "Alder, noise: ? not found. More.", false},
		{unknown, "Alder, noise: ? not found. ", false},
		{unknown, "Alder, noise: ? not found", false},
		{unknown, "Alder, noise: ? no source.", false},
		{unknown, "Birch, noise: ? not found.", false},
	} {
		cell := Cell{Text: c.answer, Behind: c.behind}
		if level := Whole(5); c.answer == known {
			cell.Level = &level
		}
		err := cell.validateBehind("Alder")
		if (err == nil) != c.good || err != nil && !strings.HasPrefix(err.Error(), "behind: ") {
			t.Errorf("%q: want good = %v, got %v", c.behind, c.good, err)
		}
	}
}

// Node writes these names of features in its own way. Its tables of letters and marks are not the ones of Go, and
// the file is right in both.
func TestFeatureNamesOfNode(t *testing.T) {
	b, err := os.ReadFile(filepath.Join("..", "..", "evals", "reader", "names-by-node.json"))
	if err != nil {
		t.Fatal(err)
	}
	f, err := parseFeatures(b, ownID(t, b))
	if err != nil {
		t.Fatalf("a file that Node writes is refused: %v", err)
	}
	// The newest Node joins this letter with a mark that Go does not know.
	text := strings.NewReplacer("\u0130nce ayar", "\u0130\u1add", "i\u0307nce ayar", "i\u1add\u0307").Replace(string(b))
	if _, err := parseFeatures([]byte(text), f.ID); err != nil || !strings.Contains(text, "i\u1add\u0307") {
		t.Errorf("a new mark: %v", err)
	}
}
