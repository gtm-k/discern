package store

import (
	"os"
	"path/filepath"
	"testing"
)

// Only a normal file counts as the visual page of a run. A link or a folder with its name does not.
func TestVisualPageIsANormalFile(t *testing.T) {
	dir := t.TempDir()
	runs := filepath.Join(dir, "runs")
	if err := os.MkdirAll(filepath.Join(runs, "folder.html"), 0o755); err != nil {
		t.Fatal(err)
	}
	outside := t.TempDir()
	makeLink(t, outside, filepath.Join(runs, "link.html"), true)
	page := filepath.Join(runs, "a.html")
	if err := os.WriteFile(page, []byte("<!doctype html>"), 0o600); err != nil {
		t.Fatal(err)
	}
	reads := RecordReads(t)
	for id, want := range map[string]string{"a": page, "missing": "", "folder": "", "link": "", "../runs/a": ""} {
		if got := OpenRun(dir, Entry{ID: id}).Page; got != want {
			t.Errorf("%s: got %q, want %q", id, got, want)
		}
	}
	for _, r := range *reads {
		if filepath.Ext(r) == ".html" {
			t.Errorf("the viewer opened %s", r)
		}
	}
}

// A link can lead to a page outside the store. Its path would look like a page of the run.
func TestLinkToAPageOutsideTheStoreIsNoVisualPage(t *testing.T) {
	dir := t.TempDir()
	runs := filepath.Join(dir, "runs")
	if err := os.MkdirAll(runs, 0o755); err != nil {
		t.Fatal(err)
	}
	outside := filepath.Join(t.TempDir(), "outside.html")
	if err := os.WriteFile(outside, []byte("<!doctype html>"), 0o600); err != nil {
		t.Fatal(err)
	}
	link := filepath.Join(runs, "a.html")
	makeLink(t, outside, link, false)
	if info, err := os.Stat(link); err != nil || !info.Mode().IsRegular() {
		t.Fatalf("precondition: the link must lead to a normal file: %v", err)
	}
	if got := OpenRun(dir, Entry{ID: "a"}).Page; got != "" {
		t.Errorf("got the page %q", got)
	}
}
