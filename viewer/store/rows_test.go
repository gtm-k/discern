package store

import (
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"testing"
)

// loadRows loads a list with these rows, and gives the messages about the rows that are left out too.
func loadRows(t *testing.T, dir string, rows ...string) ([]Entry, []string) {
	t.Helper()
	write(t, dir, "index.json", "["+strings.Join(rows, ",")+"]")
	es, err := Load(dir)
	var left *RowsError
	switch {
	case errors.As(err, &left):
		return es, left.Rows
	case err != nil:
		t.Fatalf("the list does not open: %v", err)
	}
	return es, nil
}

// levels gives a value with n levels of lists, or of objects.
func levels(n int, objects bool) string {
	if objects {
		return strings.Repeat(`{"x":`, n-1) + "{}" + strings.Repeat("}", n-1)
	}
	return strings.Repeat("[", n) + strings.Repeat("]", n)
}

// The first fault that makes the list a damaged one counts: a fault of the JSON, a level too much or one
// bad row too much. What stands behind it changes nothing, also if it is a fault of another kind.
func TestFirstFaultOfTheListCounts(t *testing.T) {
	const tooDeep, tooMany = "exceeded max depth", "more than 1,000 of its rows cannot be used"
	bad := func(n int) string { return strings.Repeat("0,", n) }
	good := indexRow("good") + ","
	for name, c := range map[string]struct{ text, says string }{
		"level 10,001":                  {"[" + good + levels(10_000, false) + "]", tooDeep},
		"level 10,001 in objects":       {"[" + good + levels(10_000, true) + "]", tooDeep},
		"level 10,001 in a later field": {`[{"later":` + levels(9_999, false) + "}]", tooDeep},
		"level 10,001 and then a fault": {"[" + strings.Repeat("[", 10_000) + "x", tooDeep},
		"level 10,001 and no end":       {"[" + strings.Repeat("[", 10_000), tooDeep},
		"very many levels":              {"[" + strings.Repeat("[", 1_000_000), tooDeep},
		"a fault and then level 10,001": {"[x," + levels(10_000, false) + "]", "invalid character 'x' looking for beginning of value"},
		"level 10,001 in bad row 1,001": {"[" + bad(1000) + levels(10_000, false) + "]", tooDeep},
		"a fault in bad row 1,001":      {"[" + bad(1000) + "[0}]", "invalid character '}' after array element"},
		"bad row 1,001":                 {"[" + bad(1001) + "0]", tooMany},
		"then level 10,001":             {"[" + bad(1001) + levels(10_000, false) + "]", tooMany},
		"then a row that is no JSON":    {"[" + bad(1001) + "x]", tooMany},
		"then no end":                   {"[" + bad(1001), tooMany},
		"then a second end":             {"[" + bad(1000) + "0]]", tooMany},
		"then no comma":                 {"[" + bad(1000) + "0 x", tooMany},
		"then zeros":                    {"[" + bad(1001) + strings.Repeat("\x00", 50), tooMany},
	} {
		dir := writeIndex(t, c.text)
		reads := RecordReads(t)
		es, err := Load(dir)
		var damaged *DamagedError
		if es != nil || !errors.As(err, &damaged) || !strings.HasSuffix(damaged.Reason, c.says) {
			t.Errorf("%s: want %q, got %d rows and %.200v", name, c.says, len(es), err)
		}
		if !slices.Equal(*reads, []string{"index.json"}) {
			t.Errorf("%s: the files %q are read", name, *reads)
		}
	}
	// One level less is no fault of the list. The outer list is the first level.
	for name, c := range map[string]struct {
		row string
		ids []string
	}{
		"lists":         {levels(9_999, false), []string{"good"}},
		"objects":       {levels(9_999, true), []string{"good"}},
		"a later field": {strings.TrimSuffix(indexRow("deep"), "}") + `,"later":` + levels(9_998, false) + "}", []string{"good", "deep"}},
	} {
		es, left := loadRows(t, t.TempDir(), indexRow("good"), c.row)
		var ids []string
		for _, e := range es {
			ids = append(ids, e.ID)
		}
		if !slices.Equal(ids, c.ids) || len(left) != 2-len(c.ids) {
			t.Errorf("level 10,000, %s: got the runs %q and %.200q", name, ids, left)
		}
	}
}

// The list has its own way from row to row. It must find the same rows and the same faults as encoding/json does
// for the whole text.
func TestListIsReadLikeOtherJSON(t *testing.T) {
	texts := 0
	test := func(text string) {
		texts++
		var rows []json.RawMessage
		err := json.Unmarshal([]byte(text), &rows)
		es, got := readRows([]byte(text))
		var damaged *DamagedError
		var left *RowsError
		wrong := new(json.UnmarshalTypeError)
		switch {
		case err != nil && !errors.As(err, &wrong) && (!errors.As(got, &damaged) || damaged.Reason != CleanText(err.Error())),
			(err != nil || rows == nil) != errors.As(got, &damaged):
			t.Errorf("%q: got %v, want %v", text, got, err)
		case damaged == nil && errors.As(got, &left) && len(es)+len(left.Rows) != len(rows),
			damaged == nil && left == nil && len(es) != len(rows):
			t.Errorf("%q: got %d rows and %v, want %d rows in all", text, len(es), got, len(rows))
		}
	}
	const signs = "[]{},:\"0a \\"
	var each func(text string, more int)
	each = func(text string, more int) {
		test(text)
		if more > 0 {
			for _, sign := range signs {
				each(text+string(sign), more-1)
			}
		}
	}
	each("", 3)
	each("[", 4)
	each("[0,", 3)
	each(`[{"`, 4)
	each(`[{"a":`, 4)
	list := `[ {"id":"a","n":[1,{"b":-0.5e+7}],"t":true} , null,"\u00e9\\\"",[],{} ]` + "\n"
	for at := range len(list) {
		test(list[:at])
		test(list[:at] + list[at+1:])
		for _, sign := range signs + "}\x00\ufeff-.n" {
			test(list[:at] + string(sign) + list[at:])
			test(list[:at] + string(sign) + list[at+1:])
		}
	}
	t.Logf("%d texts", texts)
}

// An index that was changed by hand can have more than one row for a run. The first one that can be used
// gives every field, and each later one is left out with the number of the first one.
func TestOneRowForEachRun(t *testing.T) {
	noCompare := func(row string) string { return strings.Replace(row, `"compare":"runs/a.compare.json",`, "", 1) }
	first, second := oldRow(t, "a", "First"), strings.Replace(oldRow(t, "a", "Second"), "2026-12-01", "2026-12-02", 1)
	broken, other := strings.Replace(oldRow(t, "a", "Broken"), `"outcome"`, `"result"`, 1), oldRow(t, "b", "Other")
	const missing = `Row %d of index.json (id "a") is left out: the field "outcome" is missing.`
	const again = `Row %d of index.json (id "a") is left out: row %d already shows this run.`
	for name, c := range map[string]struct {
		rows       []string
		need, date string
		left       []string
		compare    bool
	}{
		"two rows":                    {[]string{first, second}, "First", "2026-12-01", []string{fmt.Sprintf(again, 2, 1)}, true},
		"the other way round":         {[]string{second, first}, "Second", "2026-12-02", []string{fmt.Sprintf(again, 2, 1)}, true},
		"the same row":                {[]string{first, first, first}, "First", "2026-12-01", []string{fmt.Sprintf(again, 2, 1), fmt.Sprintf(again, 3, 1)}, true},
		"the first cannot be used":    {[]string{broken, second, first}, "Second", "2026-12-02", []string{fmt.Sprintf(missing, 1), fmt.Sprintf(again, 3, 2)}, true},
		"the second cannot be used":   {[]string{first, broken, second}, "First", "2026-12-01", []string{fmt.Sprintf(missing, 2), fmt.Sprintf(again, 3, 1)}, true},
		"the first has no comparison": {[]string{noCompare(first), second}, "First", "2026-12-01", []string{fmt.Sprintf(again, 2, 1)}, false},
		"the second has none":         {[]string{first, noCompare(second)}, "First", "2026-12-01", []string{fmt.Sprintf(again, 2, 1)}, true},
	} {
		dir := t.TempDir()
		writeRun(t, dir, "a", "pick-four", nil)
		remove(t, dir, "runs/a"+featuresExt)
		es, left := loadRows(t, dir, append(c.rows, other)...)
		if len(es) != 2 || es[0].ID != "a" || es[1].ID != "b" || es[0].Need != c.need || es[0].Timestamp != c.date {
			t.Errorf("%s: got %+v", name, es)
			continue
		}
		if !slices.Equal(left, c.left) {
			t.Errorf("%s: got the messages %q, want %q", name, left, c.left)
		}
		if r := OpenRun(dir, es[0]); (r.Comparison != nil) != c.compare {
			t.Errorf("%s: want a comparison = %v, got %+v", name, c.compare, r.Comparison)
		}
	}
}

// A known fault stays known, also if it stands only in a row that is left out. A row says something about a
// run only if all its fields id name this run.
func TestSignOfARowThatIsLeftOut(t *testing.T) {
	test := func(sign string, rows ...string) {
		t.Helper()
		dir := t.TempDir()
		writeRun(t, dir, "a", "tie", nil)
		find := func() Entry {
			es, left := loadRows(t, dir, rows...)
			at := slices.IndexFunc(es, func(e Entry) bool { return e.ID == "a" })
			if len(es) != 2 || len(left) != 1 || at < 0 {
				t.Fatalf("%q: got %d rows and %q", rows, len(es), left)
			}
			return es[at]
		}
		// The features file is right, so its state gives the sign.
		e := find()
		if got := values(e); got != `["","Reading lamp for a desk","Recommended with caveats",null,0.66]` {
			t.Errorf("%q: a run that is checked: got %s", rows, got)
		}
		write(t, dir, "runs/a"+reportExt, "# Another report\n")
		want := `["` + sign + `","Quiet","not checked",null,null]`
		for way, e := range map[string]Entry{"opened": OpenRun(dir, e).Entry, "list": find()} {
			if got := values(e); got != want {
				t.Errorf("%q, %s: got %s, want %s", rows, way, got, want)
			}
		}
	}
	first, other := oldRow(t, "a", "Quiet"), oldRow(t, "b", "Other")
	for row, sign := range map[string]string{
		oldRow(t, "a", "! Quiet"): "!", oldRow(t, "a", "* Quiet"): "?", oldRow(t, "a", "!Quiet"): "?", oldRow(t, "b", "! Quiet"): "?",
	} {
		test(sign, first, other, row)
	}
	for row, sign := range map[string]string{
		`{"id":"a","need":"! old"}`:                    "!",
		`{"need":"! old","id":"a"}`:                    "!",
		`{"id":"a","id":"a","need":"! old"}`:           "!",
		`{"id":"a","need":"! old","id":"b"}`:           "?",
		`{"id":"b","id":"a","need":"! old"}`:           "?",
		`{"id":"a","id":7,"need":"! old"}`:             "?",
		`{"id":null,"id":"a","need":"! old"}`:          "?",
		`{"id":["a"],"need":"! old"}`:                  "?",
		`{"id":"../a","need":"! old"}`:                 "?",
		`{"need":"! old"}`:                             "?",
		`{"id":"a","need":"! old","need":7}`:           "!",
		`{"id":"a","need":"old","need":"! old"}`:       "!",
		`{"id":"a","need":["! old"]}`:                  "?",
		`{"id":"a","Need":"! old"}`:                    "?",
		`{"id":"a","later":{"need":"! old"}}`:          "?",
		`{"later":{"id":"b"},"id":"a","need":"! old"}`: "!",
		`{"later":[{"id":"a"}],"id":"b","need":"! o"}`: "?",
		`{"\u0069d":"\u0061","need":"\u0021 old"}`:     "!",
		`{"id":"a","need":"\u200b! old"}`:              "!", // the need of a row that counts is cleaned too
		`["a","! old"]`:                                "?",
		`"! old"`:                                      "?",
	} {
		test(sign, first, other, row)
		test(sign, row, first, other)
	}
}

// Many short rows of one run do not make many copies of its files.
func TestManyRowsOfOneRun(t *testing.T) {
	const size = 7_000_000
	dir := t.TempDir()
	writeRun(t, dir, "a", "pick-four", func(f map[string]any) { f["need"] = strings.Repeat("a", size) })
	row := oldRow(t, "a", "n")
	reads := RecordReads(t)
	es, left := loadRows(t, dir, slices.Repeat([]string{row}, 1001)...)
	want := []string{"index.json", "a" + featuresExt, "a" + reportExt, "a" + compareExt}
	if len(es) != 1 || len(es[0].Need) != size || len(left) != 1000 || !slices.Equal(*reads, want) {
		t.Errorf("1,001 rows: got %d runs, %d messages and the files %.200q", len(es), len(left), *reads)
	}
	*reads = nil
	write(t, dir, "index.json", "["+strings.Repeat(row+",", 4999)+row+"]")
	var damaged *DamagedError
	if es, err := Load(dir); es != nil || !errors.As(err, &damaged) || damaged.Reason != "more than 1,000 of its rows cannot be used" || !slices.Equal(*reads, want[:1]) {
		t.Errorf("5,000 rows: got %d runs, %.200v and the files %.200q", len(es), err, *reads)
	}
}
