package store

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"
	"time"
)

// setSize makes a file longer. The system gives zeros for the new bytes, so this is fast.
func setSize(t *testing.T, path string, size int64) {
	t.Helper()
	if err := os.Truncate(path, size); err != nil {
		t.Fatal(err)
	}
}

// One byte too much in one file of a run: the file is not read, and the runs beside it stay.
func TestFileOfARunThatIsTooLarge(t *testing.T) {
	for _, ext := range []string{featuresExt, reportExt, compareExt} {
		dir := t.TempDir()
		for _, id := range []string{"a", "b", "c"} {
			writeRun(t, dir, id, "pick-four", nil)
		}
		setSize(t, filepath.Join(dir, "runs", "b"+ext), 8_000_001)
		reads := RecordReads(t)
		es := load(t, dir, oldRow(t, "a", "n"), oldRow(t, "b", "n"), oldRow(t, "c", "n"))
		if !es[0].Checked || !es[2].Checked {
			t.Errorf("%s: the other runs are %q and %q", ext, es[0].NotChecked, es[2].NotChecked)
		}
		opened := OpenRun(dir, es[1])
		for way, e := range map[string]Entry{"list": es[1], "opened": opened.Entry} {
			if want := "runs/b" + ext + " is larger than 8,000,000 bytes."; e.Checked || e.NotChecked != NoFit || e.Cause != want {
				t.Errorf("%s, %s: got %q, %q", ext, way, e.NotChecked, e.Cause)
			}
		}
		if slices.Contains(*reads, "b"+ext) || !slices.Contains(*reads, "a"+ext) {
			t.Errorf("%s: want no reading of the large file, got %q", ext, *reads)
		}
		if ext == compareExt && (opened.Comparison != nil || opened.CompareErr == nil || !strings.Contains(opened.CompareErr.Error(), "larger than 8,000,000 bytes")) {
			t.Errorf("the comparison: got %+v, %v", opened.Comparison, opened.CompareErr)
		}
		if ext == reportExt && (opened.ReportErr == nil || !strings.Contains(opened.ReportErr.Error(), "larger than 8,000,000 bytes")) {
			t.Errorf("the report: got %v", opened.ReportErr)
		}
	}
}

func TestFileOfARunWithTheLargestSize(t *testing.T) {
	for ext, field := range map[string]string{featuresExt: "", reportExt: "report", compareExt: "compare"} {
		dir := t.TempDir()
		writeRun(t, dir, "a", "pick-four", nil)
		read := func(ext string) string {
			b, err := os.ReadFile(filepath.Join(dir, "runs", "a"+ext))
			if err != nil {
				t.Fatal(err)
			}
			return string(b)
		}
		text := read(ext)
		full := text + strings.Repeat(" ", 8_000_000-len(text))
		write(t, dir, "runs/a"+ext, full)
		if field != "" {
			write(t, dir, "runs/a"+featuresExt, strings.Replace(read(featuresExt), checksum([]byte(text)), checksum([]byte(full)), 1))
		}
		e := load(t, dir, oldRow(t, "a", "n"))[0]
		if r := OpenRun(dir, e); !e.Checked || !r.Entry.Checked || r.Comparison == nil {
			t.Errorf("%s: got %q, %q", ext, e.Cause, r.Entry.Cause)
		}
	}
}

type fakeSize struct {
	fs.FileInfo
	size int64
}

func (f fakeSize) Size() int64 { return f.size }

// A file can grow between the look at its size and the reading. Then only one byte more than the limit
// is read, which is enough to see that.
func TestFileThatGrowsIsNotUsed(t *testing.T) {
	dir := t.TempDir()
	writeRun(t, dir, "a", "pick-four", nil)
	setSize(t, filepath.Join(dir, "runs", "a"+featuresExt), 9_000_000)
	look, read := lstat, readFile
	defer func() { lstat, readFile = look, read }()
	lstat = func(path string) (fs.FileInfo, error) {
		st, err := os.Lstat(path)
		if strings.HasSuffix(path, featuresExt) {
			st = fakeSize{st, 100}
		}
		return st, err
	}
	size := 0
	readFile = func(path string, most int64) ([]byte, error) {
		b, err := read(path, most)
		if strings.HasSuffix(path, featuresExt) {
			size = len(b)
		}
		return b, err
	}
	const want = "runs/a" + featuresExt + " is larger than 8,000,000 bytes."
	if e := load(t, dir, oldRow(t, "a", "n"))[0]; e.Checked || e.Cause != want || size != 8_000_001 {
		t.Errorf("got %q, %q after %d bytes", e.NotChecked, e.Cause, size)
	}
}

func TestListThatIsTooLarge(t *testing.T) {
	dir := writeIndex(t, "["+indexRow("a")+"]")
	index := filepath.Join(dir, "index.json")
	reads := RecordReads(t)
	setSize(t, index, 64_000_001)
	es, err := Load(dir)
	var damaged *DamagedError
	if es != nil || !errors.As(err, &damaged) || damaged.Reason != "it is larger than 64,000,000 bytes" || len(*reads) != 0 {
		t.Errorf("got %d rows, %v and the files %q", len(es), err, *reads)
	}
	setSize(t, index, 64_000_000) // the zeros behind the list are still a fault, but it is read
	if _, err := Load(dir); err == nil || strings.Contains(err.Error(), "larger") || !slices.Equal(*reads, []string{"index.json"}) {
		t.Errorf("the largest size: got %v and the files %q", err, *reads)
	}
}

// A list with up to 1,000 rows that cannot be used opens, and each reason can be read. With one more it
// is damaged, and no file of a run is read.
func TestListWithManyRowsThatCannotBeUsed(t *testing.T) {
	// The good rows stand between the bad ones, at the start and at the end.
	var rows, want []string
	for i := range 1000 {
		if i%250 == 0 {
			want = append(want, fmt.Sprintf("run-%d", 9999-i)) // no order by name
			rows = append(rows, indexRow(want[len(want)-1]))
		}
		rows = append(rows, []string{"0", "null", "{}", "[1]"}[i%4])
	}
	want = append(want, "a")
	rows = append(rows, indexRow("a"))
	es, err := Load(writeIndex(t, "["+strings.Join(rows, " , ")+"]"))
	var got []string
	for _, e := range es {
		got = append(got, e.ID)
	}
	var left *RowsError
	if !slices.Equal(got, want) || !errors.As(err, &left) || len(left.Rows) != 1000 {
		t.Fatalf("1,000 bad rows: got the runs %q and %.80v", got, err)
	}
	if first, last := left.Rows[0], left.Rows[999]; !strings.HasPrefix(first, "Row 2 of index.json is left out") || !strings.HasPrefix(last, "Row 1004 of index.json is left out") {
		t.Errorf("got the messages %q and %q", first, last)
	}

	for name, more := range map[string]string{"at the end": ",0", "and a good row behind it": ",0," + indexRow("b")} {
		dir := writeIndex(t, "["+strings.Join(rows, ",")+more+"]")
		reads := RecordReads(t)
		es, err := Load(dir)
		var damaged *DamagedError
		if es != nil || !errors.As(err, &damaged) || err.Error() != "index.json is damaged: more than 1,000 of its rows cannot be used" {
			t.Errorf("one more, %s: got %d rows, %.80v", name, len(es), err)
		}
		if !slices.Equal(*reads, []string{"index.json"}) {
			t.Errorf("one more, %s: the files %q are read", name, *reads)
		}
	}
}

// A damaged list may hold millions of values. The viewer reads one row after the other and stops at
// the first one above the limit, so it needs little more than the file itself.
func TestDamagedListNeedsLittle(t *testing.T) {
	const zeros = 3_999_980
	for name, text := range map[string]string{
		"many rows":              "[" + strings.Repeat("0,", zeros) + "0]",
		"one row that is a list": "[[" + strings.Repeat("0,", zeros) + "0]]",
	} {
		dir := writeIndex(t, text)
		all := allocated(func() {
			if es, err := Load(dir); err == nil || len(es) != 0 {
				t.Errorf("%s: got %d rows, %.80v", name, len(es), err)
			}
		})
		t.Logf("%-22s %4d MB", name, all>>20)
		if all > 100<<20 {
			t.Errorf("%s: %d MB, want 100 MB or less", name, all>>20)
		}
	}
	// The message of a bad row has its id. The other values of the row are not read for that.
	row, name := json.RawMessage(`{"id":"a","x":[`+strings.Repeat("0,", zeros)+"0]}"), ""
	if all := allocated(func() { name = rowName(rowID(row)) }); name != ` (id "a")` || all > 30<<20 {
		t.Errorf("the name of a large row: got %q with %d MB, want 30 MB or less", name, all>>20)
	}
}

// The largest list that is read, with nothing but rows that cannot be used.
func TestLargestDamagedListNeedsLittle(t *testing.T) {
	text := "[" + strings.Repeat("0,", 31_999_998) + "0] "
	if len(text) != 64_000_000 {
		t.Fatalf("precondition: the list has %d bytes", len(text))
	}
	dir := writeIndex(t, text)
	all := allocated(func() {
		es, err := Load(dir)
		if err == nil || es != nil || err.Error() != "index.json is damaged: more than 1,000 of its rows cannot be used" {
			t.Errorf("got %d rows, %.80v", len(es), err)
		}
	})
	t.Logf("%d bytes", all)
	if all >= 300_000_000 {
		t.Errorf("the list needs %d bytes, want less than 300,000,000", all)
	}
}

// allocated gives all the memory that work asks for, also what it gives back at once. It never holds
// more than that at one time. The number is the same on a busy computer.
func allocated(work func()) uint64 {
	var before, after runtime.MemStats
	runtime.ReadMemStats(&before)
	work()
	runtime.ReadMemStats(&after)
	return after.TotalAlloc - before.TotalAlloc
}

// The largest features file that is read may hold very many values. One such file must not take the
// memory of the whole viewer, also if its values are of the wrong kind.
func TestLargestFeaturesFileNeedsLittle(t *testing.T) {
	fill := func(before, value, after string) string {
		return before + strings.Repeat(value, (8_000_000-len(before)-len(after))/len(value)) + after
	}
	text := strings.TrimSpace(fixture(t, "tie"))
	with := func(old, now string) (before, after string) {
		before, after, ok := strings.Cut(text, old)
		if !ok {
			t.Fatalf("the file has no %s", old)
		}
		return before + now, after
	}
	files := map[string]string{
		"a list":           fill("[", "0,", "0]"),
		"lists in lists":   fill(`{"format": 1, "x": `, "[", ""),
		"an unknown field": fill(`{"x": [`, "0,", `0], "format": 1}`),
		"many formats":     fill("{", `"format":2,`, `"format":2}`),
	}
	for name, field := range map[string]string{
		"labels": `"labels": [`, "facts": `"facts": [`, "removed": `"removed": [`, "features": `"features": [`,
		"products": `"products": [`, "cells": `"cells": [`, "against": `"against": [`,
	} {
		before, after := with(field, field)
		for _, value := range []string{"0,", "{},", "null,"} {
			files[value+" in "+name] = fill(before, value, after)
		}
	}
	before, after := with(`"facts": [`, `"facts": [`)
	files["empty facts"] = fill(before, `"",`, after)
	for name, text := range files {
		start := time.Now()
		all := allocated(func() {
			if f, err := parseFeatures([]byte(text), "a"); err == nil || f != nil {
				t.Errorf("%s: the file is accepted", name)
			}
		})
		took := time.Since(start)
		t.Logf("%-20s %4d MB in %v", name, all>>20, took.Round(time.Millisecond))
		// Alone each file needs about one second. The limit for the time finds only a reader that needs
		// nearly no end, because a busy computer can be many times slower.
		if all > 300<<20 || took > 2*time.Minute {
			t.Errorf("%s: %d MB in %v, want 300 MB or less in 2 minutes or less", name, all>>20, took)
		}
	}
}
