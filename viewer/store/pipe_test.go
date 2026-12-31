//go:build unix

package store

import (
	"syscall"
	"testing"
)

func init() {
	strangeFiles["a named pipe"] = func(t *testing.T, path string) {
		if err := syscall.Mkfifo(path, 0o600); err != nil {
			t.Fatal(err)
		}
	}
}
