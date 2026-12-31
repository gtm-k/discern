package store

import (
	"io/fs"
	"path/filepath"
	"testing"
)

// WriteRun is writeRun for the tests of package store_test, which drive the whole viewer.
var WriteRun = writeRun

// ReadReport returns only the clean text of the report of run id.
func ReadReport(dir, id, mdRel string) (string, error) {
	r, err := OpenReport(dir, id, mdRel)
	if err != nil {
		return "", err
	}
	return r.Text(), nil
}

// RecordReads returns the names of all files that the viewer reads from now on, a file that is read
// two times also two times. readFile is the only function that opens a file (see
// TestOneFunctionOpensFilesAndOneSkips).
func RecordReads(t *testing.T) *[]string {
	t.Helper()
	var reads []string
	before := readFile
	readFile = func(path string, most int64) ([]byte, error) {
		reads = append(reads, filepath.Base(path))
		return before(path, most)
	}
	t.Cleanup(func() { readFile = before })
	return &reads
}

// RecordLooks returns the names of all files that the viewer looks for from now on, also of a file
// that is not there or that is not opened.
func RecordLooks(t *testing.T) *[]string {
	t.Helper()
	var looks []string
	before := lstat
	lstat = func(path string) (fs.FileInfo, error) {
		if name := filepath.Base(path); name != "runs" {
			looks = append(looks, name)
		}
		return before(path)
	}
	t.Cleanup(func() { lstat = before })
	return &looks
}
