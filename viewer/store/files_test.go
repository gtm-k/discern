package store

import (
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"syscall"
	"testing"
	"time"
)

var allKinds = []string{recordExt, reportExt, compareExt, featuresExt}

// newRuns makes a store folder with all four files of the runs "a" and "b".
func newRuns(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	if err := os.MkdirAll(filepath.Join(dir, "runs"), 0o755); err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{"a", "b"} {
		for _, ext := range allKinds {
			if err := os.WriteFile(filepath.Join(dir, "runs", id+ext), []byte("file of "+id), 0o600); err != nil {
				t.Fatal(err)
			}
		}
	}
	return dir
}

// makeLink makes a symbolic link, or for a folder on Windows a junction, which needs no
// special right.
func makeLink(t *testing.T, target, link string, folder bool) {
	t.Helper()
	if folder && runtime.GOOS == "windows" {
		if out, err := exec.Command("cmd", "/c", "mklink", "/J", link, target).CombinedOutput(); err != nil {
			t.Fatalf("mklink: %v %s", err, out)
		}
		return
	}
	if err := os.Symlink(target, link); err != nil {
		skipOnWindows(t, err)
	}
}

// skipOnWindows ends a test that needs a link. A user of Windows may not have the right to make
// one. On each other system the test must run, so there the error is a failure. A green run on
// Linux then means that the link tests ran.
func skipOnWindows(t *testing.T, err error) {
	t.Helper()
	if runtime.GOOS != "windows" {
		t.Fatalf("this test must run on this system: %v", err)
	}
	t.Skipf("this user may not make a symbolic link here: %v", err)
}

// strangeFiles gives each thing that can stand in the place of a file and is no normal file.
// A system can add its own ones.
var strangeFiles = map[string]func(t *testing.T, path string){
	"a folder": func(t *testing.T, path string) {
		if err := os.Mkdir(path, 0o755); err != nil {
			t.Fatal(err)
		}
	},
	"a link to a folder": func(t *testing.T, path string) { makeLink(t, t.TempDir(), path, true) },
	"a link to a file": func(t *testing.T, path string) {
		target := filepath.Join(t.TempDir(), "target")
		if err := os.WriteFile(target, []byte("["+indexRow("a")+"]"), 0o600); err != nil {
			t.Fatal(err)
		}
		makeLink(t, target, path, false)
	},
	"a link that leads nowhere": func(t *testing.T, path string) {
		makeLink(t, filepath.Join(t.TempDir(), "gone"), path, false)
	},
}

// A file that is read must be a normal file. A pipe would make the viewer wait without an end,
// and a link can lead out of the store.
func TestOnlyNormalFilesAreRead(t *testing.T) {
	inTime := func(t *testing.T, read func() error) error {
		t.Helper()
		done := make(chan error, 1)
		go func() { done <- read() }()
		select {
		case err := <-done:
			return err
		case <-time.After(10 * time.Second):
			t.Fatal("the reader waits without an end")
			return nil
		}
	}
	for name, put := range strangeFiles {
		t.Run(name+" as index.json", func(t *testing.T) {
			dir := newRuns(t)
			put(t, filepath.Join(dir, "index.json"))
			err := inTime(t, func() error {
				es, err := Load(dir)
				if len(es) != 0 {
					t.Errorf("rows came out of it: %+v", es)
				}
				return err
			})
			var damaged *DamagedError
			if !errors.As(err, &damaged) || !saysStrange(err) {
				t.Errorf("want a damaged list with the reason, got %v", err)
			}
		})
		for _, ext := range []string{reportExt, compareExt} {
			t.Run(name+" as "+ext, func(t *testing.T) {
				dir := newRuns(t)
				path := filepath.Join(dir, "runs", "a"+ext)
				if err := os.Remove(path); err != nil {
					t.Fatal(err)
				}
				put(t, path)
				err := inTime(t, func() error {
					if ext == compareExt {
						_, err := LoadComparison(dir, "a", "runs/a"+ext)
						return err
					}
					_, err := OpenReport(dir, "a", "runs/a"+ext)
					return err
				})
				if !saysStrange(err) {
					t.Errorf("want an error with the reason, got %v", err)
				}
			})
		}
	}
}

func saysStrange(err error) bool {
	return err != nil && (strings.Contains(err.Error(), "it is a link") || strings.Contains(err.Error(), "it is not a normal file"))
}

func TestRunFileOpensOnlyTheFilesOfTheRun(t *testing.T) {
	dir := newRuns(t)
	outside := filepath.Join(t.TempDir(), "secret.md")
	if err := os.WriteFile(outside, []byte("secret"), 0o600); err != nil {
		t.Fatal(err)
	}
	for i, ext := range allKinds {
		if b, err := readRunFile(dir, "a", "runs/a"+ext, ext); err != nil || string(b) != "file of a" {
			t.Fatalf("%s: got %q, %v", ext, b, err)
		}
		other := allKinds[(i+1)%len(allKinds)]
		for name, rel := range map[string]string{
			"a name with ..":           "../runs/a" + ext,
			"a way back into the runs": "runs/../runs/a" + ext,
			"backslashes":              "..\\runs\\a" + ext,
			"an absolute path":         filepath.Join(dir, "runs", "a"+ext),
			"a file outside":           outside,
			"another kind of file":     "runs/a" + other,
			"no end":                   "runs/a",
			"another extension":        "runs/a.exe",
			"a longer extension":       "runs/a" + ext + ".exe",
			"a stream":                 "runs/a" + ext + ":x",
			"the file of another run":  "runs/b" + ext,
			"no folder":                "a" + ext,
			"another folder":           "other/a" + ext,
			"a folder below":           "runs/x/a" + ext,
			"nothing":                  "",
		} {
			if got, err := readRunFile(dir, "a", rel, ext); err == nil || got != nil {
				t.Errorf("%s: %s (%q) is not refused: %q", ext, name, rel, got)
			}
		}
	}
}

// The names stand in a list that the Node tools read too, so that both sides refuse the same ones.
// The result may not depend on the system, because a store can move to another one.
func TestRunIDs(t *testing.T) {
	b, err := os.ReadFile(filepath.Join("..", "..", "evals", "id-cases.json"))
	if err != nil {
		t.Fatal(err)
	}
	var c struct {
		Good, Bad []string
		BadInNode []string `json:"bad_in_node"`
	}
	if err := json.Unmarshal(b, &c); err != nil {
		t.Fatal(err)
	}
	if len(c.Good) < 13 || len(c.Bad) < 30 || len(c.BadInNode) < 2 {
		t.Fatalf("the file lost cases: %d good, %d bad, %d bad in Node", len(c.Good), len(c.Bad), len(c.BadInNode))
	}
	good := append(c.Good, "20260623T100000Z-over-ear", "20260705T100000Z-run-2", "my.run", "comfort", "lpt", "com0", "a.conf", "Cel·la")
	good = append(good, c.BadInNode...) // this reader makes no normal form
	bad := append(c.Bad, "...", "/a", "C:a", "a:b", "a.fEaTuReS", "a\u001b", "a\u2028", "a\U000e0061", "a\ufe05", "a█", "░a", "a│b",
		"AUX", "Com9", "com²", "LPT³", "CONIN$", "conout$", "nul.2026", "nul .x", "aux:x", "a·· b")
	both := map[string]bool{}
	for _, id := range good {
		both[id] = true
	}
	for _, id := range bad {
		both[id] = false
	}
	for id, want := range both {
		if validID(id) != want {
			t.Errorf("%q (%+q): want allowed = %v", id, id, want)
		}
		name, _ := json.Marshal(id)
		row := strings.ReplaceAll(goodRow, "%", strings.Trim(string(name), "\""))
		es, err := Load(writeIndex(t, "["+row+"]"))
		if want && (err != nil || len(es) != 1 || es[0].ID != id) {
			t.Errorf("%q: the row is left out: %+v, %v", id, es, err)
		}
		if !want && (err == nil || len(es) != 0) {
			t.Errorf("%q: the row is accepted: %+v, %v", id, es, err)
		}
	}
}

func TestRunFileFollowsNoLink(t *testing.T) {
	t.Run("a folder that leads out of the store", func(t *testing.T) {
		dir, other := t.TempDir(), newRuns(t)
		makeLink(t, filepath.Join(other, "runs"), filepath.Join(dir, "runs"), true)
		if b, err := os.ReadFile(filepath.Join(dir, "runs", "a.md")); err != nil || string(b) != "file of a" {
			t.Fatalf("precondition: the link must work, got %q, %v", b, err)
		}
		for _, ext := range allKinds {
			if got, err := readRunFile(dir, "a", "runs/a"+ext, ext); err == nil {
				t.Errorf("%s: the link is followed to %q", ext, got)
			}
		}
	})
	for name, target := range map[string]func(dir, out string) string{
		"a file outside of the store": func(dir, out string) string { return filepath.Join(out, "runs", "a") },
		"the file of another run":     func(dir, out string) string { return filepath.Join(dir, "runs", "b") },
	} {
		t.Run(name, func(t *testing.T) {
			dir, out := newRuns(t), newRuns(t)
			for _, ext := range allKinds {
				link := filepath.Join(dir, "runs", "a"+ext)
				if err := os.Remove(link); err != nil {
					t.Fatal(err)
				}
				makeLink(t, target(dir, out)+ext, link, false)
				if got, err := readRunFile(dir, "a", "runs/a"+ext, ext); err == nil {
					t.Errorf("%s: the link is followed to %q", ext, got)
				}
			}
		})
	}
	t.Run("the store folder itself may be a link", func(t *testing.T) {
		dir := newRuns(t)
		link := filepath.Join(t.TempDir(), "store")
		makeLink(t, dir, link, true)
		if _, err := readRunFile(link, "a", "runs/a.md", reportExt); err != nil {
			t.Error(err)
		}
	})
}

// A comparison with the right file name that belongs to another run.
func TestLoadComparisonOfAnotherRun(t *testing.T) {
	dir := newRuns(t)
	b, err := os.ReadFile(filepath.Join("..", "..", "store", "example", "runs", exampleID(t)+compareExt))
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "runs", "a"+compareExt), b, 0o600); err != nil {
		t.Fatal(err)
	}
	if c, err := LoadComparison(dir, "a", "runs/a"+compareExt); err == nil || c != nil || !strings.Contains(err.Error(), "is for run") {
		t.Fatalf("want a refusal that names the other run, got %v, %v", c, err)
	}
}

func exampleID(t *testing.T) string {
	t.Helper()
	es, err := Load(filepath.Join("..", "..", "store", "example"))
	if err != nil || len(es) == 0 {
		t.Fatalf("example store: %v", err)
	}
	return es[0].ID
}

func writeIndex(t *testing.T, text string) string {
	t.Helper()
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "index.json"), []byte(text), 0o600); err != nil {
		t.Fatal(err)
	}
	return dir
}

const goodRow = `{"id":"%","timestamp":"t","need":"n","category_taxonomy":"c","beneficiary_type":"self","outcome":"RECOMMEND","reason_code":"NONE","pick":"p","confidence_overall":0.5,"json":"runs/%.json","md":"runs/%.md","compare":"runs/%.compare.json"}`

func indexRow(id string) string { return strings.ReplaceAll(goodRow, "%", id) }

// Each part of a row that the list needs is tested. A row that fails is named with the reason,
// and the rows beside it stay.
func TestLoadNamesABadRowAndKeepsTheOthers(t *testing.T) {
	change := func(old, now string) string {
		row := strings.Replace(indexRow("bad-one"), old, now, 1)
		if row == indexRow("bad-one") {
			t.Fatalf("the row has no %q", old)
		}
		return row
	}
	cases := map[string]struct{ row, says string }{
		"no object":              {`"text"`, "it is not an object"},
		"a list":                 {`[]`, "it is not an object"},
		"null":                   {"null", "it is empty"},
		"only an id":             {`{"id":"bad"}`, `(id "bad") is left out: the field "timestamp" is missing`},
		"no id":                  {change(`"id":"bad-one",`, ""), `the field "id" is missing`},
		"an empty id":            {strings.ReplaceAll(goodRow, "%", ""), "its id is not allowed"},
		"an id with a way":       {indexRow("../up"), "its id is not allowed"},
		"a hidden sign in an id": {indexRow("a\\u200b"), "its id is not allowed"},
		"a hidden sign, own way": {strings.Replace(indexRow("a"), `"id":"a"`, `"id":"a\u200b"`, 1), "its id is not allowed"},
		"a line sign in an id":   {indexRow("a\\u2028b"), "its id is not allowed"},
		"a hidden sign in md":    {change("runs/bad-one.md", "runs/bad-one\\u200b.md"), `the field "md" is not "runs/bad-one.md"`},
		"codes in it":            {strings.Replace(indexRow("evil\\u001b[2J\\u202e"), `"need":"n"`, `"need":[]`, 1), `(id "evil[2J")`},
		"another word, outcome":  {change("RECOMMEND", "BUY_NOW"), `the field "outcome" holds a word that Discern does not write`},
		"small letters, outcome": {change("RECOMMEND", "recommend"), `the field "outcome" holds a word that Discern does not write`},
		"a sign in the outcome":  {change("RECOMMEND", "RECOMMEND\\u200b"), `the field "outcome" holds a word that Discern does not write`},
		"another word, for whom": {change(`"self"`, `"me"`), `the field "beneficiary_type" holds a word that Discern does not write`},
		"json of another run":    {change("runs/bad-one.json", "runs/first.json"), `the field "json" is not "runs/bad-one.json"`},
		"md of another run":      {change("runs/bad-one.md", "runs/first.md"), `the field "md" is not "runs/bad-one.md"`},
		"md with a way":          {change("runs/bad-one.md", "../bad-one.md"), `the field "md" is not "runs/bad-one.md"`},
		"compare of another run": {change("runs/bad-one.compare.json", "runs/first.compare.json"), `the field "compare" is not "runs/bad-one.compare.json"`},
	}
	for _, field := range []string{"id", "timestamp", "need", "beneficiary_type", "outcome", "json", "md"} {
		var row map[string]any
		if err := json.Unmarshal([]byte(indexRow("bad-one")), &row); err != nil {
			t.Fatal(err)
		}
		write := func() string { b, _ := json.Marshal(row); return string(b) }
		row[field] = 7
		cases[field+" with a number"] = struct{ row, says string }{write(), `the field "` + field + `" cannot hold a value of the kind "number"`}
		row[field] = nil
		cases[field+" with null"] = struct{ row, says string }{write(), `the field "` + field + `" is missing`}
		delete(row, field)
		cases["no "+field] = struct{ row, says string }{write(), `the field "` + field + `" is missing`}
	}
	for name, bad := range cases {
		es, err := Load(writeIndex(t, "["+indexRow("first")+","+bad.row+","+indexRow("last")+"]"))
		if len(es) != 2 || es[0].ID != "first" || es[1].ID != "last" {
			t.Errorf("%s: want the two other rows and no more: %+v", name, es)
		}
		var left *RowsError
		if !errors.As(err, &left) || len(left.Rows) != 1 {
			t.Errorf("%s: want one message, got %v", name, err)
			continue
		}
		if msg := left.Rows[0]; !strings.HasPrefix(msg, "Row 2 of index.json") || !strings.Contains(msg, bad.says) || CleanText(msg) != msg {
			t.Errorf("%s: got the message %q", name, msg)
		}
	}
}

// Rows that the store writes and rows that an older version wrote stay in the list.
func TestLoadKeepsGoodRows(t *testing.T) {
	for name, row := range map[string]string{
		"all fields":                 indexRow("a"),
		"no comparison":              strings.Replace(indexRow("a"), `,"compare":"runs/a.compare.json"`, "", 1),
		"comparison is null":         strings.Replace(indexRow("a"), `"runs/a.compare.json"`, "null", 1),
		"no pick":                    strings.Replace(indexRow("a"), `"pick":"p"`, `"pick":null`, 1),
		"no confidence":              strings.Replace(indexRow("a"), `0.5`, "null", 1),
		"no optional field":          `{"id":"a","timestamp":"t","need":"n","beneficiary_type":"recipient","outcome":"INSUFFICIENT_EVIDENCE","json":"runs/a.json","md":"runs/a.md"}`,
		"caveats":                    strings.Replace(indexRow("a"), "RECOMMEND", "RECOMMEND_WITH_CAVEATS", 1),
		"a later field with parts":   strings.Replace(indexRow("a"), `"id"`, `"laterField":{"a":1,"b":[{"a":2},{"a":3}]},"id"`, 1),
		"a field of a later version": strings.Replace(indexRow("a"), `"id"`, `"later":1,"id"`, 1),
		"the name of another file":   strings.Replace(indexRow("a"), `"id"`, `"Labels":1,"id"`, 1),
	} {
		if es, err := Load(writeIndex(t, "["+row+"]")); err != nil || len(es) != 1 || es[0].ID != "a" {
			t.Errorf("%s: got %+v, %v", name, es, err)
		}
	}
}

func TestLoadCleansTheIndex(t *testing.T) {
	var row map[string]any
	if err := json.Unmarshal([]byte(indexRow("a")), &row); err != nil {
		t.Fatal(err)
	}
	for _, field := range []string{"timestamp", "need", "category_taxonomy", "reason_code", "pick"} {
		row[field] = dirty
	}
	b, _ := json.Marshal([]any{row})
	es, err := loadIndex(writeIndex(t, string(b)))
	if err != nil {
		t.Fatal(err)
	}
	if e := es[0]; e.Timestamp != cleaned || e.Need != cleaned || e.Category != cleaned || e.ReasonCode != cleaned || *e.Pick != cleaned {
		t.Errorf("not clean: %+v", e)
	}
	if _, err := Load(writeIndex(t, "{\"a\u001b\":")); err == nil || CleanText(err.Error()) != err.Error() {
		t.Errorf("want an error with a clean text, got %v", err)
	}
}

// The id in the comparison file is tested as it stands there. An id that is right only after
// cleaning is another id.
func TestLoadComparisonTestsTheRawID(t *testing.T) {
	b, err := os.ReadFile(filepath.Join("..", "..", "store", "example", "runs", exampleID(t)+compareExt))
	if err != nil {
		t.Fatal(err)
	}
	dir := newRuns(t)
	for id, good := range map[string]bool{"a": true, "a\\u200b": false, "\\u001ba": false, "b": false} {
		text := strings.Replace(string(b), exampleID(t), id, 1)
		if err := os.WriteFile(filepath.Join(dir, "runs", "a"+compareExt), []byte(text), 0o600); err != nil {
			t.Fatal(err)
		}
		if c, err := LoadComparison(dir, "a", "runs/a"+compareExt); (err == nil) != good || (c != nil) != good {
			t.Errorf("id %q in the file: got %v", id, err)
		}
	}
	if c, err := LoadComparison(dir, "a\u200b", "runs/a"+compareExt); err == nil || c != nil {
		t.Errorf("a row with a hidden sign in its id: got %v, %v", c, err)
	}
}

func TestReportsReadsEachTextOnce(t *testing.T) {
	dir := newRuns(t)
	r := NewReports(dir)
	reads := 0
	r.Read = func(dir, id, md string) (Report, error) { reads++; return OpenReport(dir, id, md) }
	good := Entry{ID: "a", MD: "runs/a.md"}
	for range 3 {
		if has, err := r.Has(good, "file of a"); err != nil || !has {
			t.Fatalf("got %v, %v", has, err)
		}
		if has, err := r.Has(good, "file of b"); err != nil || has {
			t.Fatalf("a text that is not there: got %v, %v", has, err)
		}
	}
	if reads != 1 {
		t.Fatalf("want one read, got %d", reads)
	}
	// The file of another run stays refused. A file that comes back is read after Retry.
	if has, err := r.Has(Entry{ID: "a", MD: "runs/b.md"}, "file"); err == nil || has {
		t.Fatalf("the file of another run: got %v, %v", has, err)
	}
	file := filepath.Join(dir, "runs", "b.md")
	if err := os.Remove(file); err != nil {
		t.Fatal(err)
	}
	late := Entry{ID: "b", MD: "runs/b.md"}
	reads = 0
	for range 10 {
		if _, err := r.Has(late, "back"); err == nil {
			t.Fatal("want an error for a file that is not there")
		}
	}
	if reads != 1 {
		t.Fatalf("ten searches tried the missing file %d times, want one time", reads)
	}
	if err := os.WriteFile(file, []byte("BACK"), 0o600); err != nil {
		t.Fatal(err)
	}
	r.Retry()
	if has, err := r.Has(late, "back"); err != nil || !has {
		t.Fatalf("a file that came back: got %v, %v", has, err)
	}
}

// The filter looks at the first 1,000,000 bytes of a report, and the screens can learn that it did not
// look at all of it.
func TestSearchLooksAtTheFirstPartOfAReport(t *testing.T) {
	const limit = 1_000_000
	e := Entry{ID: "a", MD: "runs/a.md"}
	fill := func(size int) string { return strings.Repeat("x", size) }
	has := func(r *Reports, q string) bool {
		t.Helper()
		found, err := r.Has(e, q)
		if err != nil {
			t.Fatal(err)
		}
		return found
	}
	for name, c := range map[string]struct {
		text        string
		kiwi, mango bool // the words that are found
		partial     bool
	}{
		"a short report":                 {"Kiwi and Mango", true, true, false},
		"the largest one":                {"Kiwi" + fill(limit-9) + "Mango", true, true, false},
		"one byte more":                  {"Kiwi" + fill(limit-9) + "Mango.", true, true, true},
		"a word behind the end":          {"Kiwi" + fill(limit-4) + "Mango", true, false, true},
		"a word on both sides":           {"Kiwi" + fill(limit-6) + "Mango", true, false, true},
		"bytes that the cleaner removes": {"Kiwi" + strings.Repeat("\x1b", 9) + fill(limit-13) + "Mango", true, false, true},
		"a letter on both sides":         {"Kiwi" + fill(limit-5) + "éMango", true, false, true},
	} {
		dir := newRuns(t)
		write(t, dir, "runs/a.md", c.text)
		r := NewReports(dir)
		if r.Partial() {
			t.Errorf("%s: partial before the first search", name)
		}
		if has(r, "kiwi") != c.kiwi || has(r, "mango") != c.mango || r.Partial() != c.partial {
			t.Errorf("%s: got kiwi = %v, mango = %v, partial = %v", name, has(r, "kiwi"), has(r, "mango"), r.Partial())
		}
		if has(r, "no such word") || r.Partial() != c.partial {
			t.Errorf("%s: a search that finds nothing: partial = %v", name, r.Partial())
		}
		// A report that was read again for the screen follows the same rule.
		for _, again := range []struct {
			text    string
			partial bool
		}{{"Plum", false}, {"Plum" + fill(limit) + "Mango", true}} {
			r.Update(e, Report{Bytes: []byte(again.text)}, nil)
			if !has(r, "plum") || has(r, "mango") || has(r, "kiwi") || r.Partial() != again.partial {
				t.Errorf("%s, read again: got partial = %v, want %v", name, r.Partial(), again.partial)
			}
		}
		r.Update(e, Report{}, errors.New("the report is gone"))
		if found, err := r.Has(e, "plum"); found || err == nil || r.Partial() {
			t.Errorf("%s, gone: got %v, %v, partial = %v", name, found, err, r.Partial())
		}
	}
}

// Two rows can lead to one file: many systems see no difference between runs/abc.md and runs/ABC.md. Equal reports
// are one text in memory, and a text that no run has any more goes away.
func TestFilterKeepsEqualReportsOnce(t *testing.T) {
	files := map[string]string{"abc": "kiwi", "Abc": "kiwi", "ABC": "kiwi", "b": "kiwi and plum"}
	read := func(_, id, _ string) (Report, error) {
		b := []byte(files[id])
		return Report{Bytes: b, SHA256: checksum(b)}, nil
	}
	r := NewReports("")
	r.Read = read
	entry := func(id string) Entry { return Entry{ID: id, MD: "runs/" + id + reportExt} }
	keeps := func(step string, texts int) {
		t.Helper()
		for id, text := range files {
			for _, q := range []string{"kiwi", "plum", "mango"} {
				if found, err := r.Has(entry(id), q); err != nil || found != strings.Contains(text, q) {
					t.Errorf("%s: %s in the report of %s: got %v, %v", step, q, id, found, err)
				}
			}
		}
		if len(r.texts) != texts {
			t.Errorf("%s: %d texts are kept, want %d", step, len(r.texts), texts)
		}
	}
	keeps("the first search", 2)
	for i, id := range []string{"abc", "Abc", "ABC"} {
		files[id] = "mango"
		report, err := read("", id, "")
		r.Update(entry(id), report, err)
		keeps(id+" has a new report", []int{3, 3, 2}[i])
	}
	r.Update(entry("b"), Report{}, errors.New("the report is gone"))
	if len(r.texts) != 1 {
		t.Errorf("a report is gone: %d texts are kept, want 1", len(r.texts))
	}
}

// The limit of the search never leaves a half of a character. The half would become U+FFFD, and a search for this
// sign would find a report that does not hold it. The sign itself is found like each other one.
func TestSearchCutsNoCharacterInTwo(t *testing.T) {
	const limit = 1_000_000
	e := Entry{ID: "a", MD: "runs/a.md"}
	dir := newRuns(t)
	for _, sign := range []string{"é", "静", "😀", "\ufffd", "&#233;", "&#x1f600;", "&amp;#233;"} {
		for before := limit - len(sign) - 1; before <= limit+1; before++ {
			for _, behind := range []string{"Mango", sign + sign} {
				text := strings.Repeat("x", before) + sign + behind
				write(t, dir, "runs/a.md", text)
				r, again := NewReports(dir), NewReports(dir)
				if _, err := again.Has(e, "x"); err != nil {
					t.Fatal(err)
				}
				again.Update(e, Report{Bytes: []byte(text)}, nil)
				for way, r := range map[string]*Reports{"read": r, "read again": again} {
					found, err := r.Has(e, sign)
					broken, _ := r.Has(e, "\ufffd")
					if whole := before+len(sign) <= limit; err != nil || found != whole || broken != (whole && sign == "\ufffd") || !r.Partial() {
						t.Errorf("%s, %+q behind %d letters: found = %v, U+FFFD is found = %v, partial = %v, %v", way, sign, before, found, broken, r.Partial(), err)
					}
				}
			}
		}
	}
	// A report that ends at the limit has nothing that is cut.
	write(t, dir, "runs/a.md", strings.Repeat("x", limit-2)+"é")
	if r := NewReports(dir); func() bool { found, _ := r.Has(e, "xé"); return !found || r.Partial() }() {
		t.Error("the last character of the largest report is lost")
	}
}

// The checksum is that of the bytes in the file, not that of the clean text.
func TestOpenReportGivesTheBytesAndTheirChecksum(t *testing.T) {
	dir := newRuns(t)
	raw := []byte("a\x1b[8mb\r\n")
	if err := os.WriteFile(filepath.Join(dir, "runs", "a.md"), raw, 0o600); err != nil {
		t.Fatal(err)
	}
	r, err := OpenReport(dir, "a", "runs/a.md")
	if err != nil {
		t.Fatal(err)
	}
	const sum = "3a3f34fc440719031d8f762f765690f82999b58377500fc6f97edcf2a5b1b62e" // sha256sum of the 8 bytes
	if string(r.Bytes) != string(raw) || r.SHA256 != sum || r.Text() != "a[8mb\n" {
		t.Errorf("got %q, %s, %q", r.Bytes, r.SHA256, r.Text())
	}
	if r, err := OpenReport(dir, "a", "runs/b.md"); err == nil || r.Bytes != nil || r.SHA256 != "" {
		t.Errorf("the file of another run: got %+v, %v", r, err)
	}
}

// A list that is damaged must not look like an empty store.
func TestLoadDamagedIndex(t *testing.T) {
	const tooMany = "more than 1,000 of its rows cannot be used"
	many := "[" + strings.Repeat("0,", 1001) // what stands behind the last one of them changes nothing
	for text, reason := range map[string]string{
		"null":       "it holds null and no list of runs",
		" null\n":    "it holds null and no list of runs",
		"{}":         `it holds one value of the kind "object" and no list of runs`,
		"7":          `it holds one value of the kind "number" and no list of runs`,
		"\"runs\"":   `it holds one value of the kind "string" and no list of runs`,
		"true":       `it holds one value of the kind "bool" and no list of runs`,
		"":           "unexpected end of JSON input",
		"[{":         "unexpected end of JSON input",
		many:         tooMany,
		"[] []":      "invalid character '[' after top-level value",
		many + "0]]": tooMany,
		many + "x]":  tooMany,
		"[1 2]":      "invalid character '2' after array element",
	} {
		if es, err := Load(writeIndex(t, text)); err == nil || es != nil || err.Error() != "index.json is damaged: "+reason {
			t.Errorf("%.40q: want an error that calls the file damaged, got %v, %v", text, es, err)
		}
	}
	if es, err := Load(writeIndex(t, "[]")); err != nil || len(es) != 0 {
		t.Errorf("an empty list is no damage: %v, %v", es, err)
	}
}

// A long id is shortened between two characters, never inside of one that has several parts.
func TestRowNameCutsNoCharacterInTwo(t *testing.T) {
	const family = "👨\u200d👩\u200d👧"
	for before := 50; before <= 62; before++ {
		for name, part := range map[string]string{"emoji sequence": family, "letter and accent": "e\u0301", "wide letter": "静"} {
			id := strings.Repeat("a", before) + strings.Repeat(part, 9)
			got := rowName(id)
			short, ok := strings.CutPrefix(got, " (id \""+strings.Repeat("a", min(before, 59)))
			if !ok || strings.Contains(got, "\\u") {
				t.Fatalf("%s after %d letters: got %q", name, before, got)
			}
			short = strings.TrimLeft(strings.TrimSuffix(strings.TrimSuffix(short, "\")"), "…"), "a")
			if strings.Trim(strings.ReplaceAll(short, part, ""), "") != "" {
				t.Errorf("%s after %d letters: a part of it is left: %q", name, before, got)
			}
		}
	}
	if got := rowName(family); got != " (id \""+family+"\")" {
		t.Errorf("got %q", got)
	}
}

// A search finds a text also if the accent stands in it as a character of its own, or if the
// letters are large.
func TestSearchComparesOneFormOfTheText(t *testing.T) {
	forms := []string{"café 5", "cafe\u0301 5", "CAFÉ 5", "CAFE\u0301 5", "ca\u200bfé 5"}
	for _, text := range forms {
		dir := newRuns(t)
		if err := os.WriteFile(filepath.Join(dir, "runs", "a.md"), []byte("the "+text+" fan"), 0o600); err != nil {
			t.Fatal(err)
		}
		for _, q := range append(forms, " café ", "É") {
			r := NewReports(dir)
			inReport := Filter([]Entry{{ID: "a", MD: "runs/a.md"}}, q, func(e Entry, q string) bool {
				has, err := r.Has(e, q)
				return err == nil && has
			})
			inRow := Filter([]Entry{{ID: "a", Need: CleanText("the " + text + " fan")}}, q)
			if len(inReport) != 1 || len(inRow) != 1 {
				t.Errorf("%+q is not found in %+q: in the report %d, in the row %d", q, text, len(inReport), len(inRow))
			}
		}
	}
	if es := Filter([]Entry{{ID: "a", Need: "x"}}, " \u200b "); len(es) != 1 {
		t.Error("a search that holds no visible sign must leave the list as it is")
	}
}

// The viewer has one function that opens files, and the tests have one that skips. A second one
// could forget what the first one tests.
func TestOneFunctionOpensFilesAndOneSkips(t *testing.T) {
	// Without a bracket, because "read := os.ReadFile" is a second way too. The second part finds a
	// package that a file imports under another name.
	opens := regexp.MustCompile(`\b(?:os|ioutil|syscall|windows|unix)\.(?:ReadFile|Open\w*|DirFS|NewFile|CopyFS)\b|(?m:^\s*(?:import\s+)?[\w.]+\s+"(?:os|io/ioutil|syscall)")`)
	skips := regexp.MustCompile(`\bt\.Skip(?:f|Now)?\(`)
	var opened, skipped []string
	err := filepath.WalkDir("..", func(path string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() || filepath.Ext(path) != ".go" {
			return err
		}
		b, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		find, found := opens, &opened
		if strings.HasSuffix(path, "_test.go") {
			find, found = skips, &skipped
		}
		for range find.FindAll(b, -1) {
			*found = append(*found, filepath.ToSlash(path))
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(opened) != 1 || opened[0] != "../store/store.go" {
		t.Errorf("want one place that opens files, readFile in store.go, got %v", opened)
	}
	if len(skipped) != 1 || skipped[0] != "../store/files_test.go" {
		t.Errorf("want one place that skips, skipOnWindows in files_test.go, got %v", skipped)
	}
}

// encoding/json reads "ID" also as "id", and the last one wins. So a row could be tested as one
// run and shown as another one. Each field may stand one time, in its own letters.
func TestLoadRefusesAFieldInOtherLetters(t *testing.T) {
	end := func(more string) string { return strings.TrimSuffix(indexRow("a"), "}") + "," + more + "}" }
	for name, row := range map[string]string{
		"id and later ID":            end(`"ID":"b"`),
		"ID and all paths of b":      end(`"ID":"b","JSON":"runs/b.json","MD":"runs/b.md","Compare":"runs/b.compare.json"`),
		"id two times":               end(`"id":"b"`),
		"id two times, one the same": end(`"id":"a"`),
		"id written with a code":     end(`"\u0069d":"b"`),
		"only ID":                    strings.Replace(indexRow("a"), `"id"`, `"ID"`, 1),
		"only Compare":               strings.Replace(indexRow("a"), `"compare"`, `"Compare"`, 1),
		"only Pick":                  strings.Replace(indexRow("a"), `"pick"`, `"PICK"`, 1),
		"a long s in json":           end(`"j\u017fon":"runs/b.json"`),
		"an unknown field two times": end(`"later":1,"Later":2`),
		"inside of a later field":    end(`"later":{"x":1,"x":2}`),
	} {
		es, err := Load(writeIndex(t, "["+indexRow("first")+","+row+"]"))
		var left *RowsError
		if len(es) != 1 || es[0].ID != "first" || !errors.As(err, &left) || len(left.Rows) != 1 || !strings.Contains(left.Rows[0], "the field \"") {
			t.Errorf("%s: want the row left out with the name of the field, got %d rows, %v", name, len(es), err)
		}
	}
}

func TestLoadComparisonRefusesAFieldInOtherLetters(t *testing.T) {
	b, err := os.ReadFile(filepath.Join("..", "..", "store", "example", "runs", exampleID(t)+compareExt))
	if err != nil {
		t.Fatal(err)
	}
	dir := newRuns(t)
	text := strings.Replace(string(b), exampleID(t), "a", 1)
	load := func(text string) error {
		if err := os.WriteFile(filepath.Join(dir, "runs", "a"+compareExt), []byte(text), 0o600); err != nil {
			t.Fatal(err)
		}
		_, err := LoadComparison(dir, "a", "runs/a"+compareExt)
		return err
	}
	if err := load(text); err != nil {
		t.Fatalf("precondition: the file must be good: %v", err)
	}
	for name, more := range map[string][2]string{
		"ID before id":           {`"id"`, `"ID": "b", "id"`},
		"need two times":         {`"need"`, `"need": "other", "need"`},
		"Need before need":       {`"need"`, `"Need": "other", "need"`},
		"Product in an item":     {`"product"`, `"Product": "Other", "product"`},
		"a score two times":      {`"evidence":`, `"evidence": 0.1, "evidence":`},
		"Considered in counts":   {`"considered"`, `"Considered": 1, "considered"`},
		"Series in the radar":    {`"series"`, `"Series": [], "series"`},
		"status with other sign": {`"status"`, `"\u017ftatus": "pick", "status"`},
	} {
		changed := strings.Replace(text, more[0], more[1], 1)
		if changed == text {
			t.Fatalf("%s: the file has no %s", name, more[0])
		}
		if err := load(changed); err == nil || !strings.Contains(err.Error(), "the field \"") {
			t.Errorf("%s: want an error with the name of the field, got %v", name, err)
		}
	}
	// The other way round: the right id comes first, and an id of another run later.
	last := strings.TrimSuffix(strings.TrimSpace(text), "}")
	for _, more := range []string{`"ID": "b"`, `"id": "a"`, `"Items": []`} {
		if err := load(last + "," + more + "}"); err == nil || !strings.Contains(err.Error(), "the field \"") {
			t.Errorf("%s at the end: got %v", more, err)
		}
	}
}

type fakeInfo struct {
	fs.FileInfo
	mode fs.FileMode
}

func (f fakeInfo) Mode() fs.FileMode { return f.mode }

// If the system cannot say what stands at a path, the file is not read, and the reason is named.
func TestInspectionThatFailsRefusesTheFile(t *testing.T) {
	dir := newRuns(t)
	if err := os.WriteFile(filepath.Join(dir, "index.json"), []byte("["+indexRow("a")+"]"), 0o600); err != nil {
		t.Fatal(err)
	}
	fault := errors.New("the disk does not answer")
	readers := map[string]func() error{
		"index.json": func() error { _, err := Load(dir); return err },
		"a.md":       func() error { _, err := OpenReport(dir, "a", "runs/a.md"); return err },
		"a.compare.json": func() error {
			_, err := LoadComparison(dir, "a", "runs/a.compare.json")
			return err
		},
	}
	defer func() { lstat, readlink = os.Lstat, os.Readlink }()
	for name, read := range readers {
		for _, where := range []string{name, "runs"} {
			if name == "index.json" && where == "runs" {
				continue
			}
			lstat, readlink = os.Lstat, os.Readlink
			if err := read(); err != nil && strings.Contains(err.Error(), fault.Error()) {
				t.Fatalf("precondition: %v", err)
			}
			lstat = func(path string) (fs.FileInfo, error) {
				if filepath.Base(path) == where {
					return nil, fault
				}
				return os.Lstat(path)
			}
			if err := read(); err == nil || !strings.Contains(err.Error(), fault.Error()) {
				t.Errorf("%s, Lstat fails for %s: got %v", name, where, err)
			}
			// An entry of Windows that Go does not know: only Readlink can say if it is a link.
			lstat = func(path string) (fs.FileInfo, error) {
				st, err := os.Lstat(path)
				if err == nil && filepath.Base(path) == where {
					return fakeInfo{st, st.Mode() | fs.ModeIrregular}, nil
				}
				return st, err
			}
			readlink = func(path string) (string, error) {
				if filepath.Base(path) == where {
					return "", fault
				}
				return os.Readlink(path)
			}
			if err := read(); err == nil || !strings.Contains(err.Error(), fault.Error()) {
				t.Errorf("%s, Readlink fails for %s: got %v", name, where, err)
			}
			readlink = func(string) (string, error) { return "elsewhere", nil }
			if err := read(); !saysStrange(err) {
				t.Errorf("%s, a junction in the place of %s: got %v", name, where, err)
			}
			// The answer of Go for an entry that is no link, for example a file that a cloud
			// folder keeps online. It can be read like any other file.
			readlink = func(path string) (string, error) {
				return "", &fs.PathError{Op: "readlink", Path: path, Err: syscall.ENOENT}
			}
			if err := read(); err != nil && !strings.Contains(err.Error(), "parse comparison") {
				t.Errorf("%s, an online file in the place of %s: got %v", name, where, err)
			}
		}
	}
}
