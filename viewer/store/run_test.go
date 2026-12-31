package store

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"syscall"
	"testing"
)

func write(t *testing.T, dir, name, text string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Join(dir, "runs"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, filepath.FromSlash(name)), []byte(text), 0o600); err != nil {
		t.Fatal(err)
	}
}

func remove(t *testing.T, dir, name string) {
	t.Helper()
	if err := os.Remove(filepath.Join(dir, filepath.FromSlash(name))); err != nil {
		t.Fatal(err)
	}
}

func comparisonOf(id string) string {
	return `{"id":"` + id + `","need":"n","axes":["fundamentals","consensus","evidence","clean"],"dealbreaker_rules":[],` +
		`"counts":{"considered":1,"eligible":1,"removed":0},"radar_default":{"series":["P"]},"items":[{"product":"P","maker":"M","status":"pick",` +
		`"disqualified_reason":null,"dealbreaker_rule":null,"durable_unresolved":false,` +
		`"scores":{"fundamentals":0.5,"consensus_raw":1,"consensus_norm":1,"evidence":0.5,"clean":1}}]}`
}

// writeRun writes the three outputs of a run: a report, a comparison file and the features file of
// a fixture with the id and the checksums that fit. change can change its values before that.
func writeRun(t *testing.T, dir, id, name string, change func(f map[string]any)) {
	t.Helper()
	report, comparison := "# The report of "+id+"\n", comparisonOf(id)
	write(t, dir, "runs/"+id+reportExt, report)
	write(t, dir, "runs/"+id+compareExt, comparison)
	f := object(t, []byte(fixture(t, name)))
	f["id"] = id
	f["files"] = map[string]any{"report": checksum([]byte(report)), "compare": checksum([]byte(comparison))}
	if change != nil {
		change(f)
	}
	b, err := json.Marshal(f)
	if err != nil {
		t.Fatal(err)
	}
	write(t, dir, "runs/"+id+featuresExt, string(b))
}

func noComparison(f map[string]any) { f["files"].(map[string]any)["compare"] = nil }

// oldRow is a row that an earlier reindex left: it has another result than the files of the run.
func oldRow(t *testing.T, id, need string) string {
	t.Helper()
	b, err := json.Marshal(map[string]any{"id": id, "timestamp": "2026-12-01", "need": need, "category_taxonomy": "test", "beneficiary_type": "self",
		"outcome": "RECOMMEND", "reason_code": "NONE", "pick": "Old Pick", "confidence_overall": 0.9,
		"json": "runs/" + id + ".json", "md": "runs/" + id + ".md", "compare": "runs/" + id + ".compare.json"})
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func load(t *testing.T, dir string, rows ...string) []Entry {
	t.Helper()
	write(t, dir, "index.json", "["+strings.Join(rows, ",")+"]")
	es, err := Load(dir)
	if err != nil || len(es) != len(rows) {
		t.Fatalf("got %d rows, %v", len(es), err)
	}
	return es
}

// values gives what the list shows of a row.
func values(e Entry) string {
	b, _ := json.Marshal([]any{e.Sign, e.Need, e.Outcome, e.Pick, e.Confidence})
	return string(b)
}

// The index can be older than the files of a run, for example after a crash between the two.
func TestListTakesItsValuesFromTheFeaturesFile(t *testing.T) {
	dir := t.TempDir()
	want := map[string]string{
		"tie":             `["","Reading lamp for a desk","Recommended with caveats",null,0.66]`,
		"pick-four":       `["","Quiet headphones for long train rides","Recommended with caveats","Alder Quiet 5",0.7]`,
		"smallest-table":  `["*","Fan for a small room","Recommended","Yarrow Breeze",0.71]`,
		"old-run":         `["?","Speaker for a balcony","Recommended with caveats","Willow Tone 7",0.79]`,
		"recalled-pick":   `["!","Kettle for a small kitchen",%,null,0.62]`,
		"untested-record": `["!","Night light for a hall",%,null,null]`,
	}
	var rows []string
	for name := range want {
		writeRun(t, dir, name, name, nil)
		rows = append(rows, oldRow(t, name, "! Old need"))
	}
	for _, e := range load(t, dir, rows...) {
		b, err := json.Marshal(object(t, []byte(fixture(t, e.ID)))["outcome"].(map[string]any)["words"])
		if err != nil {
			t.Fatal(err)
		}
		if got := values(e); got != strings.Replace(want[e.ID], "%", string(b), 1) || !e.Checked || e.NotChecked != "" {
			t.Errorf("%s: got %s, %q", e.ID, got, e.NotChecked)
		}
	}
}

// Each way in which the files of a run can fail to fit, with the sentence that a person reads and
// the line that names the cause.
var misfits = map[string]struct {
	why, cause string
	spoil      func(t *testing.T, dir, id string)
}{
	"no features file": {NoResult, "runs/a.features.compare.json is missing.", func(t *testing.T, dir, id string) { remove(t, dir, "runs/"+id+featuresExt) }},
	"no runs folder": {NoResult, "The folder runs is missing.", func(t *testing.T, dir, id string) {
		if err := os.Rename(filepath.Join(dir, "runs"), filepath.Join(dir, "moved")); err != nil {
			t.Fatal(err)
		}
	}},
	"a file in the place of the folder": {NoFit, "The folder runs is not a normal folder.", func(t *testing.T, dir, id string) {
		if err := os.Rename(filepath.Join(dir, "runs"), filepath.Join(dir, "moved")); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, "runs"), []byte("a file"), 0o600); err != nil {
			t.Fatal(err)
		}
	}},
	"a newer format": {NewerFormat, "runs/a.features.compare.json has a format that is higher than 1.", func(t *testing.T, dir, id string) {
		write(t, dir, "runs/"+id+featuresExt, fixture(t, "bad/format-2"))
	}},
	"another report": {NoFit, "runs/a.md has changed since the run was saved.", func(t *testing.T, dir, id string) {
		write(t, dir, "runs/"+id+reportExt, "# The report of "+id+"!\n")
	}},
	"no report": {NoFit, "runs/a.md is missing.", func(t *testing.T, dir, id string) { remove(t, dir, "runs/"+id+reportExt) }},
	"another comparison": {NoFit, "runs/a.compare.json has changed since the run was saved.", func(t *testing.T, dir, id string) {
		write(t, dir, "runs/"+id+compareExt, comparisonOf(id)+" ")
	}},
	"no comparison file": {NoFit, "runs/a.compare.json is missing.", func(t *testing.T, dir, id string) { remove(t, dir, "runs/"+id+compareExt) }},
	"an empty object": {NoFit, "runs/a.features.compare.json breaks a rule. format: is missing.", func(t *testing.T, dir, id string) {
		write(t, dir, "runs/"+id+featuresExt, "{}")
	}},
	"no JSON": {NoFit, "runs/a.features.compare.json is no JSON file. The fault is near byte 1.", func(t *testing.T, dir, id string) {
		write(t, dir, "runs/"+id+featuresExt, "secret")
	}},
	"half of the file": {NoFit, "runs/a.features.compare.json is no JSON file. The fault is near byte 28.", func(t *testing.T, dir, id string) {
		write(t, dir, "runs/"+id+featuresExt, `{ "format": 1, "id": "secret`)
	}},
	"a second value": {NoFit, "runs/a.features.compare.json is no JSON file. The fault is near byte %.", func(t *testing.T, dir, id string) {
		b, err := os.ReadFile(filepath.Join(dir, "runs", id+featuresExt))
		if err != nil {
			t.Fatal(err)
		}
		write(t, dir, "runs/"+id+featuresExt, string(b)+"secret")
	}},
	"a byte that is no text": {NoFit, "runs/a.features.compare.json holds a broken character at byte 11.", func(t *testing.T, dir, id string) {
		write(t, dir, "runs/"+id+featuresExt, "{\"need\ufffd\"\xff")
	}},
	"half of a character": {NoFit, "runs/a.features.compare.json holds a broken character at byte 15.", func(t *testing.T, dir, id string) {
		write(t, dir, "runs/"+id+featuresExt, `{"format":1,"n\ud800":1}`)
	}},
	// A damaged file is no file of a newer version, also if it has a higher format.
	"a newer format, with a byte that is no text": {NoFit, "runs/a.features.compare.json holds a broken character at byte 22.", func(t *testing.T, dir, id string) {
		write(t, dir, "runs/"+id+featuresExt, "{\"format\":2,\"need\":\"a\xff\"}")
	}},
	"a newer format, cut": {NoFit, "runs/a.features.compare.json is no JSON file. The fault is near byte 18.", func(t *testing.T, dir, id string) {
		write(t, dir, "runs/"+id+featuresExt, `{"format":2,"x":[1`)
	}},
	"a newer format, with a word that is no JSON": {NoFit, "runs/a.features.compare.json is no JSON file. The fault is near byte 21.", func(t *testing.T, dir, id string) {
		write(t, dir, "runs/"+id+featuresExt, `{"format":2,"need": secret}`)
	}},
	"a newer format, with a second value": {NoFit, "runs/a.features.compare.json is no JSON file. The fault is near byte 13.", func(t *testing.T, dir, id string) {
		write(t, dir, "runs/"+id+featuresExt, `{"format":2}{"format":1}`)
	}},
	"a newer format, with zeros behind it": {NoFit, "runs/a.features.compare.json is no JSON file. The fault is near byte 13.", func(t *testing.T, dir, id string) {
		write(t, dir, "runs/"+id+featuresExt, `{"format":2}`+strings.Repeat("\x00", 50))
	}},
	"two formats": {NoFit, "runs/a.features.compare.json breaks a rule. format: stands there two times.", func(t *testing.T, dir, id string) {
		write(t, dir, "runs/"+id+featuresExt, `{"format":2,"id":5,"format":2}`)
	}},
	"a format that is nearly a newer one": {NoFit, "runs/a.features.compare.json breaks a rule. format: holds a value that Discern does not write.", func(t *testing.T, dir, id string) {
		write(t, dir, "runs/"+id+featuresExt, `{"id":5,"format":2.0000000000000001}`)
	}},
	"the features file of another run": {NoFit, "runs/a.features.compare.json belongs to another run.", func(t *testing.T, dir, id string) {
		writeRun(t, dir, id, "pick-four", func(f map[string]any) { f["id"] = "another-run" })
	}},
	"a broken rule in it": {NoFit, "runs/a.features.compare.json breaks a rule. pick: is not the product with the label pick.", func(t *testing.T, dir, id string) {
		writeRun(t, dir, id, "pick-four", func(f map[string]any) { f["pick"] = nil })
	}},
	"a fault in two files": {NoFit, "runs/a.md is missing.", func(t *testing.T, dir, id string) {
		remove(t, dir, "runs/"+id+reportExt)
		remove(t, dir, "runs/"+id+compareExt)
	}},
}

func TestRunThatIsNotChecked(t *testing.T) {
	for name, c := range misfits {
		for need, want := range map[string]string{
			"Quiet":                `["?","Quiet","not checked",null,null]`,
			"* Quiet":              `["?","Quiet","not checked",null,null]`,
			"? Quiet":              `["?","Quiet","not checked",null,null]`,
			"? ! Quiet":            `["?","! Quiet","not checked",null,null]`, // only the first sign goes, also if the run opens again
			"! Quiet":              `["!","Quiet","not checked",null,null]`,
			"\"! important\" lamp": `["?","\"! important\" lamp","not checked",null,null]`,
			"! \"* starred\" lamp": `["!","\"* starred\" lamp","not checked",null,null]`,
			"!important, no space": `["?","!important, no space","not checked",null,null]`,
			"":                     `["?","","not checked",null,null]`,
		} {
			dir := t.TempDir()
			writeRun(t, dir, "a", "pick-four", nil)
			before := load(t, dir, oldRow(t, "a", need))[0]
			if !before.Checked {
				t.Fatalf("precondition: %s", before.NotChecked)
			}
			c.spoil(t, dir, "a")
			// The same answer comes from a new list, and from the open list when the run opens.
			opened := OpenRun(dir, before)
			for way, e := range map[string]Entry{"list": load2(t, dir), "opened": opened.Entry, "opened again": OpenRun(dir, opened.Entry).Entry} {
				if values(e) != want || e.NotChecked != c.why || e.Checked {
					t.Errorf("%s, %s, need %q: got %s, %q", name, way, need, values(e), e.NotChecked)
				}
				before, after, open := strings.Cut(c.cause, "%") // the sign stands for a number
				if !open && e.Cause != c.cause || !strings.HasPrefix(e.Cause, before) || !strings.HasSuffix(e.Cause, after) {
					t.Errorf("%s, %s: got the cause %q, want %q", name, way, e.Cause, c.cause)
				}
			}
		}
	}
	if NoResult != "This run has no check result and no chart yet." || NoFit != "The files of this run do not fit together." ||
		NewerFormat != "This comparison was made by a newer Discern. Rebuild the viewer: cd viewer && go build -o discern-view ." {
		t.Error("a sentence for the reader has changed")
	}
}

// If the system cannot read a file, the cause holds the number of its error. The text of the system
// and the path on this computer do not belong into the line.
func TestCauseHasTheErrorCodeOfTheSystem(t *testing.T) {
	fault := error(&fs.PathError{Op: "read", Path: "C:\\Users\\someone\\store", Err: syscall.Errno(32)})
	for _, ext := range []string{featuresExt, reportExt, compareExt} {
		for name, spoil := range map[string]func(string) string{
			"the look at it fails": func(name string) string {
				lstat = func(path string) (fs.FileInfo, error) {
					if filepath.Base(path) == name {
						return nil, fault
					}
					return os.Lstat(path)
				}
				return "runs/a" + ext
			},
			"the look at the folder fails": func(string) string {
				looks := 0
				lstat = func(path string) (fs.FileInfo, error) {
					if filepath.Base(path) == "runs" {
						// One look for each file, in the order features, report, comparison.
						if looks++; looks > slices.Index([]string{featuresExt, reportExt, compareExt}, ext) {
							return nil, fault
						}
					}
					return os.Lstat(path)
				}
				return "The folder runs"
			},
			"the reading fails": func(name string) string {
				before := readFile
				readFile = func(path string, most int64) ([]byte, error) {
					if filepath.Base(path) == name {
						return nil, fault
					}
					return before(path, most)
				}
				return "runs/a" + ext
			},
		} {
			dir := t.TempDir()
			writeRun(t, dir, "a", "pick-four", nil)
			before := readFile
			who := spoil("a" + ext)
			e := load(t, dir, oldRow(t, "a", "n"))[0]
			lstat, readFile = os.Lstat, before
			if want := who + " cannot be read: error 32 of the system."; e.NotChecked != NoFit || e.Cause != want {
				t.Errorf("%s, %s: got %q, %q, want %q", ext, name, e.NotChecked, e.Cause, want)
			}
		}
	}
	// Each other fault has no number.
	if got := causeOf("runs/a.md", &fs.PathError{Op: "read", Path: "secret", Err: errors.New("secret")}); got != "runs/a.md cannot be read." {
		t.Errorf("a fault with no number: got %q", got)
	}
	// A path that must be cleaned for the screen does not hide the kind of the fault.
	dir := filepath.Join(t.TempDir(), "a\u200bb")
	writeRun(t, dir, "a", "pick-four", nil)
	remove(t, dir, "runs/a"+reportExt)
	if e := load(t, dir, oldRow(t, "a", "n"))[0]; e.Cause != "runs/a.md is missing." {
		t.Errorf("a hidden sign in the path: got %q", e.Cause)
	}
	remove(t, dir, "runs/a"+compareExt)
	r := OpenRun(dir, load(t, dir, oldRow(t, "a", "n"))[0])
	for name, err := range map[string]error{"report": r.ReportErr, "comparison": r.CompareErr} {
		if err == nil || !strings.Contains(err.Error(), "ab") || CleanText(err.Error()) != err.Error() {
			t.Errorf("%s, a hidden sign in the message: got %q", name, err)
		}
	}
}

// The cause goes to a terminal. It names the place in the file and never repeats what stands there.
func TestCauseHoldsNoTextOfTheFile(t *testing.T) {
	const marker = "Zq7 marker"
	file := object(t, []byte(fixture(t, "pick-four")))
	cases := map[string]string{"no JSON": marker, "no JSON behind the start": `{"format": 1, "id": "a", ` + marker, "a list": `["` + marker + `"]`}
	add := func(place string) {
		b, err := json.Marshal(file)
		if err != nil {
			t.Fatal(err)
		}
		cases[place] = string(b)
	}
	// Each value becomes the marker one time, and each object gets a field with this name.
	var walk func(value any, place string, set func(any))
	walk = func(value any, place string, set func(any)) {
		set(marker)
		add(place)
		set(value)
		switch v := value.(type) {
		case map[string]any:
			v[marker] = marker
			add(place + " with one more field")
			delete(v, marker)
			for name, inner := range v {
				walk(inner, place+"."+name, func(now any) { v[name] = now })
				delete(v, name)
				v[strings.ToUpper(name)+marker] = inner
				add(place + "." + name + " with another name")
				delete(v, strings.ToUpper(name)+marker)
				v[name] = inner
			}
		case []any:
			for i, inner := range v[:min(len(v), 2)] {
				walk(inner, fmt.Sprintf("%s[%d]", place, i), func(now any) { v[i] = now })
			}
		}
	}
	for name, value := range file {
		walk(value, name, func(now any) { file[name] = now })
	}
	refused := 0
	for name, text := range cases {
		dir := t.TempDir()
		write(t, dir, "runs/a"+featuresExt, text)
		e := load(t, dir, oldRow(t, "a", "n"))[0]
		if e.NotChecked == NoResult || e.Cause == "" || CleanText(e.Cause) != e.Cause {
			t.Errorf("%s: got %q, %q", name, e.NotChecked, e.Cause)
		}
		if strings.Contains(strings.ToLower(e.Cause), "zq7") || strings.Contains(e.Cause, "'Z'") {
			t.Errorf("%s: a text of the file stands in %q", name, e.Cause)
		}
		if strings.Contains(e.Cause, "breaks a rule") {
			refused++
		}
	}
	if refused < 150 {
		t.Errorf("only %d files break a rule", refused)
	}
	// A run that is checked has no cause, also after a reading that had one.
	dir := t.TempDir()
	writeRun(t, dir, "a", "pick-four", nil)
	e := load(t, dir, oldRow(t, "a", "n"))[0].withResult(nil, NoFit, "A cause.")
	if now := OpenRun(dir, e).Entry; e.Cause != "A cause." || now.Cause != "" || now.NotChecked != "" {
		t.Errorf("got %q and then %q", e.Cause, now.Cause)
	}
}

// The index can be right about a fault, and the features file too. Both are known for as long as the
// viewer runs, so a file that is damaged later does not lower the sign.
func TestKnownFaultKeepsItsSign(t *testing.T) {
	steps := []struct{ fixture, sign string }{ // an empty name: the features file is damaged
		{"tie", ""}, {"", "?"}, {"smallest-table", "*"}, {"", "?"}, {"old-run", "?"}, {"", "?"},
		{"recalled-pick", "!"}, {"", "!"}, {"", "!"},
		{"tie", ""}, {"", "!"}, // it had the sign before in this session
	}
	dir := t.TempDir()
	writeRun(t, dir, "a", "tie", nil)
	e := load(t, dir, oldRow(t, "a", "* Quiet"))[0]
	for i, step := range steps {
		if step.fixture == "" {
			write(t, dir, "runs/a"+featuresExt, "{}")
		} else {
			writeRun(t, dir, "a", step.fixture, nil)
		}
		e = OpenRun(dir, e).Entry
		if e.Sign != step.sign || e.Checked == (step.fixture == "") {
			t.Errorf("step %d, %q: got the sign %q, want %q", i, step.fixture, e.Sign, step.sign)
		}
		if step.fixture == "" && (e.Need != "Quiet" || e.Outcome != "not checked" || e.Pick != nil || e.Confidence != nil) {
			t.Errorf("step %d: got %s", i, values(e))
		}
	}
	// The first reading of the list counts too.
	writeRun(t, dir, "a", "recalled-pick", nil)
	first := load(t, dir, oldRow(t, "a", "Quiet"))[0]
	remove(t, dir, "runs/a"+featuresExt)
	if now := OpenRun(dir, first).Entry; first.Sign != "!" || now.Sign != "!" || now.NotChecked != NoResult {
		t.Errorf("got %q and then %q, %q", first.Sign, now.Sign, now.NotChecked)
	}
}

// A damaged character is found through the list and through an opened run. The other two files fit.
func TestBrokenCharacterInTheStore(t *testing.T) {
	for text, good := range map[string]bool{"\xff": false, `\ud800`: false, "\ufffd": true, `\ufffd`: true} {
		dir := t.TempDir()
		writeRun(t, dir, "a", "pick-four", nil)
		b, err := os.ReadFile(filepath.Join(dir, "runs", "a"+featuresExt))
		if err != nil {
			t.Fatal(err)
		}
		changed := strings.Replace(string(b), "Quiet headphones", "Quiet"+text+"headphones", 1)
		if changed == string(b) {
			t.Fatal("precondition: the need must change")
		}
		write(t, dir, "runs/a"+featuresExt, changed)
		e := load(t, dir, oldRow(t, "a", "n"))[0]
		for way, e := range map[string]Entry{"list": e, "opened": OpenRun(dir, e).Entry} {
			if e.Checked != good || good && !strings.HasPrefix(e.Need, "Quiet\ufffdheadphones") || !good && !strings.Contains(e.Cause, "broken character") {
				t.Errorf("%+q, %s: want good = %v, got %q, %q, %q", text, way, good, e.NotChecked, e.Cause, e.Need)
			}
		}
	}
}

// load2 loads the list again, with the index as it is.
func load2(t *testing.T, dir string) Entry {
	t.Helper()
	es, err := Load(dir)
	if err != nil || len(es) != 1 {
		t.Fatalf("got %d rows, %v", len(es), err)
	}
	return es[0]
}

// One bad run changes nothing for the rows beside it.
func TestOneRunThatDoesNotFitLeavesTheOthers(t *testing.T) {
	dir := t.TempDir()
	for _, id := range []string{"a", "b", "c"} {
		writeRun(t, dir, id, "pick-four", nil)
	}
	write(t, dir, "runs/b"+featuresExt, strings.Repeat("[", 20000))
	es := load(t, dir, oldRow(t, "a", "n"), oldRow(t, "b", "n"), oldRow(t, "c", "n"))
	if !es[0].Checked || es[1].Checked || !es[2].Checked {
		t.Errorf("got %q, %q, %q", es[0].NotChecked, es[1].NotChecked, es[2].NotChecked)
	}
}

// Each bad file, as the features file of a run whose other two files fit.
func TestNoBadFileIsAPassInTheStore(t *testing.T) {
	dir := t.TempDir()
	write(t, dir, "runs/x", "")
	for name, b := range fixtures(t, "bad", 338) {
		if onlyForNode[name] != "" {
			continue
		}
		f := object(t, b)
		id, ok := f["id"].(string)
		if !ok || !validID(id) {
			id = "a"
		}
		report, comparison := "# "+id, comparisonOf(id)
		if files, ok := f["files"].(map[string]any); ok {
			// A value that has the right form gets the checksum that fits, so that it hides nothing.
			for key, text := range map[string]string{"report": report, "compare": comparison} {
				if sum, ok := files[key].(string); ok && forms["hash"].MatchString(sum) {
					files[key] = checksum([]byte(text))
				}
			}
		}
		b, err := json.Marshal(f)
		if err != nil {
			t.Fatal(err)
		}
		write(t, dir, "runs/"+id+reportExt, report)
		write(t, dir, "runs/"+id+compareExt, comparison)
		write(t, dir, "runs/"+id+featuresExt, string(b))
		var row Entry
		if err := json.Unmarshal([]byte(oldRow(t, id, "* Quiet")), &row); err != nil {
			t.Fatal(err)
		}
		why := NoFit
		if name == "format-2" {
			why = NewerFormat
		}
		for _, show := range []bool{false, true} {
			r := readRun(dir, row, show)
			if e := r.Entry; r.Features != nil || e.Checked || e.NotChecked != why || values(e) != `["?","Quiet","not checked",null,null]` {
				t.Errorf("%s: got %s, %q", name, values(e), e.NotChecked)
			} else if want := "runs/" + id + featuresExt + " breaks a rule. " + faultOf(t, name); why == NoFit && !strings.HasPrefix(e.Cause, want) {
				t.Errorf("%s: got the cause %q, want %q", name, e.Cause, want)
			}
		}
	}
}

func TestComparisonFileOfARun(t *testing.T) {
	open := func(t *testing.T, change func(map[string]any), spoil func(dir string), row func(string) string) (Run, []string) {
		t.Helper()
		dir := t.TempDir()
		writeRun(t, dir, "a", "pick-four", change)
		if spoil != nil {
			spoil(dir)
		}
		text := oldRow(t, "a", "n")
		if row != nil {
			text = row(text)
		}
		reads := RecordLooks(t)
		e := load(t, dir, text)[0]
		r := OpenRun(dir, e)
		if e.Checked != r.Entry.Checked || e.Checked != (r.Features != nil) {
			t.Error("the list and the opened run give two answers")
		}
		return r, *reads
	}
	noField := func(row string) string { return strings.Replace(row, `"compare":"runs/a.compare.json",`, "", 1) }
	if noField(oldRow(t, "a", "n")) == oldRow(t, "a", "n") {
		t.Fatal("precondition: the row must lose its field")
	}
	comparisonFile := "a" + compareExt

	if r, _ := open(t, nil, nil, nil); !r.Entry.Checked || r.Comparison == nil || r.CompareErr != nil {
		t.Errorf("a hash that fits: got %+v", r)
	}
	if r, _ := open(t, nil, nil, noField); !r.Entry.Checked || r.Comparison == nil || r.Comparison.ID != "a" {
		t.Errorf("a hash that fits, and a row with no field compare: got %+v", r)
	}
	// A file that is not there has no checksum, also not the one of a file with no bytes.
	for field, ext := range map[string]string{"report": reportExt, "compare": compareExt} {
		empty := func(f map[string]any) { f["files"].(map[string]any)[field] = checksum(nil) }
		r, _ := open(t, empty, func(dir string) { remove(t, dir, "runs/a"+ext) }, nil)
		if want := "runs/a" + ext + " is missing."; r.Entry.Checked || r.Entry.NotChecked != NoFit || r.Entry.Cause != want {
			t.Errorf("the checksum of no bytes and no %s file: got %q, %q", field, r.Entry.NotChecked, r.Entry.Cause)
		}
	}
	for name, spoil := range map[string]func(dir string){
		"the file is there": nil,
		"the file is gone":  func(dir string) { remove(t, dir, "runs/"+comparisonFile) },
	} {
		for _, row := range []func(string) string{nil, noField} {
			r, reads := open(t, noComparison, spoil, row)
			if !r.Entry.Checked || r.Comparison != nil || r.CompareErr != nil {
				t.Errorf("null, %s: want a checked run with no comparison, got %+v", name, r)
			}
			if slices.Contains(reads, comparisonFile) {
				t.Errorf("null, %s: the file is opened: %q", name, reads)
			}
		}
	}
	// The features file is right in itself, so its null counts also if the report does not fit.
	changedReport := func(dir string) { write(t, dir, "runs/a"+reportExt, "# Another report\n") }
	for name, spoil := range map[string]func(dir string){
		"another report": changedReport,
		"no report":      func(dir string) { remove(t, dir, "runs/a"+reportExt) },
	} {
		r, reads := open(t, noComparison, spoil, nil)
		if r.Entry.NotChecked != NoFit || r.Comparison != nil || r.CompareErr != nil || slices.Contains(reads, comparisonFile) {
			t.Errorf("null, %s: want no comparison and no reading of its file, got %+v and %q", name, r, reads)
		}
	}
	// Each other run that is not checked shows the comparison file only if the row names it. looks is the
	// number of looks at that file if the row names none: the list and the opened run need its checksum
	// as long as the features file and the report are right.
	nullField := func(row string) string { return strings.Replace(row, `"runs/a.compare.json"`, "null", 1) }
	gone := func(dir string) { remove(t, dir, "runs/a"+featuresExt) }
	damaged := func(dir string) { gone(dir); write(t, dir, "runs/"+comparisonFile, "{}") }
	missing := func(dir string) { remove(t, dir, "runs/"+comparisonFile) }
	tooLarge := func(dir string) { setSize(t, filepath.Join(dir, "runs", comparisonFile), 8_000_001) }
	for name, c := range map[string]struct {
		change func(map[string]any)
		spoil  func(dir string)
		fault  bool // the comparison file itself cannot be shown
		looks  int
	}{
		"no features file":                          {nil, gone, false, 0},
		"another report":                            {nil, changedReport, false, 0},
		"another comparison":                        {nil, func(dir string) { write(t, dir, "runs/"+comparisonFile, comparisonOf("a")+" ") }, false, 2},
		"null in a file with a fault":               {func(f map[string]any) { noComparison(f); f["pick"] = nil }, nil, false, 0},
		"null in a file of another run":             {func(f map[string]any) { noComparison(f); f["id"] = "b" }, nil, false, 0},
		"null in a file of a new format":            {func(f map[string]any) { noComparison(f); f["format"] = 2 }, nil, false, 0},
		"no features file and a damaged comparison": {nil, damaged, true, 0},
		"a comparison that is too large":            {nil, tooLarge, true, 2},
		"a comparison that is missing":              {nil, missing, true, 2},
		"no features file and no comparison":        {nil, func(dir string) { gone(dir); missing(dir) }, true, 0},
	} {
		r, _ := open(t, c.change, c.spoil, nil)
		if r.Entry.Checked || (r.Comparison == nil) != c.fault || (r.CompareErr != nil) != c.fault {
			t.Errorf("%s: want the comparison of a run that is not checked, or its fault, got %+v", name, r)
		}
		if unread := c.fault && name != "no features file and a damaged comparison"; r.CompareUnread != unread {
			t.Errorf("%s: the file could not be read: got %v, want %v", name, r.CompareUnread, unread)
		}
		for _, row := range []func(string) string{noField, nullField} {
			r, looks := open(t, c.change, c.spoil, row)
			if r.Entry.Checked || r.Comparison != nil || r.CompareErr != nil {
				t.Errorf("%s, and a row that names none: want no comparison, got %+v", name, r)
			}
			if n := len(slices.DeleteFunc(looks, func(name string) bool { return name != comparisonFile })); n != c.looks {
				t.Errorf("%s, and a row that names none: %d looks at the comparison file, want %d", name, n, c.looks)
			}
		}
	}
}

// The list opens no file that cannot change its answer about a run.
func TestListOpensNoFileInVain(t *testing.T) {
	features, report := "a"+featuresExt, "a"+reportExt
	for name, c := range map[string]struct {
		spoil func(dir string)
		want  []string
	}{
		"no features file": {func(dir string) { remove(t, dir, "runs/"+features) }, []string{features}},
		"a damaged one":    {func(dir string) { write(t, dir, "runs/"+features, "{}") }, []string{features}},
		"another report":   {func(dir string) { write(t, dir, "runs/"+report, "# Another report\n") }, []string{features, report}},
	} {
		dir := t.TempDir()
		writeRun(t, dir, "a", "pick-four", nil)
		c.spoil(dir)
		reads := RecordLooks(t)
		load(t, dir, oldRow(t, "a", "n"))
		if want := append([]string{"index.json"}, c.want...); !slices.Equal(*reads, want) {
			t.Errorf("%s: got %q, want %q", name, *reads, want)
		}
	}
}

// OpenRun reads the files again: an open list can be older than they are.
func TestOpenRunReadsTheFilesAgain(t *testing.T) {
	dir := t.TempDir()
	writeRun(t, dir, "a", "pick-four", nil)
	e := load(t, dir, oldRow(t, "a", "n"))[0]
	writeRun(t, dir, "a", "smallest-table", nil)
	const report, comparison = "# A new report", " "
	write(t, dir, "runs/a"+reportExt, report)
	write(t, dir, "runs/a"+compareExt, comparisonOf("a")+comparison)
	if r := OpenRun(dir, e); r.Entry.NotChecked != NoFit {
		t.Errorf("only two files are new: got %q", r.Entry.NotChecked)
	}
	writeRun(t, dir, "a", "smallest-table", nil)
	r := OpenRun(dir, e)
	if got := values(r.Entry); got != `["*","Fan for a small room","Recommended","Yarrow Breeze",0.71]` || r.Entry.NotChecked != "" {
		t.Errorf("got %s, %q", got, r.Entry.NotChecked)
	}
	if r.Report.Text() != "# The report of a\n" || r.Report.SHA256 != r.Features.Files.Report {
		t.Errorf("got the report %q", r.Report.Text())
	}
}

// Each of the three files must be a normal file of this run.
func TestCheckedRunNeedsNormalFiles(t *testing.T) {
	for name, put := range strangeFiles {
		for _, ext := range []string{featuresExt, reportExt, compareExt} {
			t.Run(name+" as "+ext, func(t *testing.T) {
				dir := t.TempDir()
				writeRun(t, dir, "a", "pick-four", nil)
				remove(t, dir, "runs/a"+ext)
				put(t, filepath.Join(dir, "runs", "a"+ext))
				e := load(t, dir, oldRow(t, "a", "n"))[0]
				if e.Checked || e.NotChecked != NoFit {
					t.Errorf("got %q", e.NotChecked)
				}
				want := "runs/a" + ext + " is not a normal file."
				if strings.HasPrefix(name, "a link") {
					want = "runs/a" + ext + " is a link, and Discern follows no link inside the store folder."
				}
				if e.Cause != want {
					t.Errorf("got the cause %q, want %q", e.Cause, want)
				}
			})
		}
	}
	// A link to a file with the right content is refused too, inside and outside of the store.
	for name, target := range map[string]func(dir string) string{
		"out of the store": func(string) string { return filepath.Join(t.TempDir(), "x") },
		"in the store":     func(dir string) string { return filepath.Join(dir, "runs", "b"+featuresExt) },
	} {
		t.Run("a link "+name, func(t *testing.T) {
			dir := t.TempDir()
			writeRun(t, dir, "a", "pick-four", nil)
			link, to := filepath.Join(dir, "runs", "a"+featuresExt), target(dir)
			if err := os.Rename(link, to); err != nil {
				t.Fatal(err)
			}
			makeLink(t, to, link, false)
			if e := load(t, dir, oldRow(t, "a", "n"))[0]; e.Checked || e.NotChecked != NoFit {
				t.Errorf("got %q", e.NotChecked)
			}
		})
	}
	// The system does not say what the entry is.
	dir := t.TempDir()
	writeRun(t, dir, "a", "pick-four", nil)
	defer func() { lstat = os.Lstat }()
	lstat = func(path string) (fs.FileInfo, error) {
		if strings.HasSuffix(path, featuresExt) {
			return nil, errors.New("the disk does not answer")
		}
		return os.Lstat(path)
	}
	if e := load(t, dir, oldRow(t, "a", "n"))[0]; e.Checked || e.NotChecked != NoFit {
		t.Errorf("got %q", e.NotChecked)
	}
}

// The comparison file of the last release stays readable.
func TestOldComparisonFileOpens(t *testing.T) {
	paths, err := filepath.Glob(filepath.Join("..", "..", "evals", "compat", "0.2.0", "*"+compareExt))
	if err != nil || len(paths) == 0 {
		t.Fatalf("no old comparison file: %v", err)
	}
	for _, path := range paths {
		b, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		id := strings.TrimSuffix(filepath.Base(path), compareExt)
		dir := t.TempDir()
		write(t, dir, "runs/"+id+compareExt, string(b))
		r := OpenRun(dir, load(t, dir, oldRow(t, id, "Quiet"))[0])
		if r.CompareErr != nil || r.Comparison == nil {
			t.Fatalf("%s: %v", id, r.CompareErr)
		}
		items := object(t, b)["items"].([]any)
		if len(items) == 0 || len(r.Comparison.Items) != len(items) || r.Comparison.Items[0].Product != items[0].(map[string]any)["product"] {
			t.Errorf("%s: got %+v", id, r.Comparison.Items)
		}
		if r.Entry.NotChecked != NoResult {
			t.Errorf("%s: got %q", id, r.Entry.NotChecked)
		}
	}
}
