package store

import (
	"crypto/sha256"
	"errors"
	"fmt"
	"io/fs"
	"path/filepath"
	"strings"
	"syscall"
)

// What a run that is not checked says in place of its result. The command that makes its files
// again helps in the first two cases and not in the third one.
const (
	NoResult    = "This run has no check result and no chart yet."
	NoFit       = "The files of this run do not fit together."
	NewerFormat = "This comparison was made by a newer Discern. Rebuild the viewer: " + Rebuild

	// Rebuild is the command of the last text.
	Rebuild = "cd viewer && go build -o discern-view ."
)

// notChecked stands in the list in place of the outcome.
const notChecked = "not checked"

// Run is one reading of the files of a run.
type Run struct {
	Entry      Entry     // the row with the values of this reading
	Features   *Features // nil if the run is not checked
	Report     Report
	ReportErr  error // why there is no report
	Comparison *Comparison
	CompareErr error // why the comparison cannot be shown. It is nil too if the run has none.
	// CompareUnread says that CompareErr is a fault of the reading: the file is missing or could not be read.
	CompareUnread bool
	Page          string // the full path of the visual page. It is empty if there is none.
}

// OpenRun reads the files of the run of e now, because a save or reindex can have made them new
// since the list was read.
func OpenRun(dir string, e Entry) Run {
	r := readRun(dir, e, true)
	r.Page = visualPage(dir, e.ID)
	return r
}

// visualPage returns the full path of runs/<id>.html if a normal file has this name. A link or a folder counts
// as not there, like for each other file of a run. Discern never opens the page.
func visualPage(dir, id string) string {
	path, err := runFile(dir, id, pageExt)
	if err == nil {
		_, err = inspect(path, 0)
	}
	if err == nil {
		path, err = filepath.Abs(path)
	}
	if err != nil {
		return ""
	}
	return CleanText(path)
}

// readRun gives the one answer about a run: its features file counts only if it is right in itself
// and if the report and the comparison file have the SHA-256 that stands in it. The sign in the
// list, the comparison screen and the form of the report all rest on this answer.
//
// The list needs the answer alone. It passes show = false, and then no file is read that cannot
// change the answer.
func readRun(dir string, e Entry, show bool) Run {
	var r Run
	f, why, cause := readFeatures(dir, e.ID)
	// A features file that is right in itself says if the run has a comparison, and not the row or
	// the folder. A report that does not fit changes nothing about that.
	none := f != nil && f.Files.Compare == nil
	if f != nil || show {
		r.Report, r.ReportErr = OpenReport(dir, e.ID, e.MD)
	}
	if f != nil && f.Files.Report != r.Report.SHA256 {
		f, why, cause = nil, NoFit, causeOf("runs/"+e.ID+reportExt, r.ReportErr)
	}
	// If the features file does not count, a comparison that the row names is shown as what it is: a
	// table with no check. If the row names none, the run has none.
	named := e.Compare != nil
	if !none && (f != nil || show && named) {
		name := "runs/" + e.ID + compareExt
		b, err := readRunFile(dir, e.ID, name, compareExt)
		if f != nil && (err != nil || *f.Files.Compare != checksum(b)) {
			f, why, cause = nil, NoFit, causeOf(name, err)
		}
		if show && (f != nil || named) {
			r.CompareUnread = err != nil
			if err == nil {
				r.Comparison, err = parseComparison(b, e.ID)
			}
			r.CompareErr = cleanError(err)
		}
	}
	r.Features, r.Entry = f, e.withResult(f, why, cause)
	return r
}

// readFeatures reads the features file of run id. If it cannot be used, why is the sentence for a
// person and cause names the fault.
func readFeatures(dir, id string) (f *Features, why, cause string) {
	name := "runs/" + id + featuresExt
	b, err := readRunFile(dir, id, name, featuresExt)
	if err == nil {
		if f, err = parseFeatures(b, id); err == nil {
			return f, "", ""
		}
		var fault fileFault
		if !errors.As(err, &fault) {
			err = fileFault("breaks a rule. " + err.Error())
		}
	}
	switch {
	case errors.Is(err, fs.ErrNotExist):
		why = NoResult
	case errors.Is(err, errNewerFormat):
		why = NewerFormat
	default:
		why = NoFit
	}
	return nil, why, causeOf(name, err)
}

// causeOf says in one clean line why the file name of a run does not count. err is nil if the file
// can be read, but is not the one that was saved with the run. The line holds no text of the file.
func causeOf(name string, err error) string {
	why := "cannot be read"
	var fault fileFault
	var system syscall.Errno
	switch {
	case err == nil:
		why = "has changed since the run was saved"
	case errors.Is(err, fs.ErrNotExist):
		why = "is missing"
	case errors.As(err, &fault):
		why = string(fault)
	case errors.As(err, &system):
		why += fmt.Sprintf(": error %d of the system", int(system))
	}
	if errors.As(err, new(folderError)) {
		name = "The folder runs"
	}
	return CleanText(name + " " + why + ".")
}

func checksum(b []byte) string { return fmt.Sprintf("%x", sha256.Sum256(b)) }

// The signs of a row. A run with no broken rule has none.
var signs = map[string]string{"warning": "!", "record": "*", "old": "?"}

// hasWarning reports whether a need of the index starts with the sign of a warning about the pick.
func hasWarning(need string) bool { return strings.HasPrefix(need, "! ") }

// withResult returns the row with the values of f. If f is nil, the run is not checked: no value
// of the index that says something about the result stays, because the index can be older than the
// files of the run. The other values of the row stay. A known fault keeps its sign: the one in the
// need of the index, one of a row that was left out, and one that a reading before this one gave.
func (e Entry) withResult(f *Features, why, cause string) Entry {
	if !e.Checked && e.NotChecked == "" { // the first reading: Need is still the one of the index
		e.IndexNeed = e.Need
	}
	e.Checked, e.NotChecked, e.Cause = f != nil, why, cause
	if f != nil {
		e.Sign, e.Need, e.Outcome, e.Pick, e.Confidence = signs[f.State], f.Need, f.Outcome.Words, f.Pick, f.Confidence
		e.warned = e.warned || e.Sign == "!"
		return e
	}
	e.Sign, e.Need, e.Outcome, e.Pick, e.Confidence = "?", e.IndexNeed, notChecked, nil, nil
	e.warned = e.warned || hasWarning(e.IndexNeed)
	if e.warned {
		e.Sign = "!"
	}
	if hasWarning(e.IndexNeed) || strings.HasPrefix(e.IndexNeed, "* ") || strings.HasPrefix(e.IndexNeed, "? ") {
		e.Need = e.IndexNeed[2:]
	}
	return e
}
