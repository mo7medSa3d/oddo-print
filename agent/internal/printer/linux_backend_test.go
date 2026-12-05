//go:build linux

package printer

import (
	"bytes"
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/yaseir-agent/agent/internal/config"
)

func TestLinuxDirectUSBPathValidationAndFactory(t *testing.T) {
	// Reject arbitrary filesystem paths, nested paths, and traversal attempts.
	for _, bad := range []string{
		"/etc/passwd",
		"/tmp/fake.bin",
		"/dev/usb/lp0/../../etc/passwd",
		"/dev/usb/lp0/evil",
		"/dev/yaseir-usb-foo/bar",
		"COM1",
	} {
		_, err := New(config.PrinterConfig{
			ID:       "usb-bad",
			Name:     "Bad",
			Type:     "usb",
			Protocol: "escpos",
			Endpoint: bad,
		})
		if err == nil {
			t.Fatalf("expected factory.New to reject non-printer USB path %q", bad)
		}
	}

	// Accept valid Linux usblp and persistent udev symlink paths.
	for _, good := range []string{"/dev/usb/lp0", "/dev/yaseir-usb-04b8-0202-SN123"} {
		p, err := New(config.PrinterConfig{
			ID:        "usb-ok",
			Name:      "Receipt",
			Type:      "usb",
			Protocol:  "escpos",
			Endpoint:  good,
			USBVID:    "04b8",
			USBPID:    "0202",
			USBSerial: "SN123",
		})
		if err != nil {
			t.Fatalf("expected factory.New to accept %q, got: %v", good, err)
		}
		usb, ok := p.(*USBPrinter)
		if !ok {
			t.Fatalf("expected *USBPrinter, got %T", p)
		}
		if usb.Identify() != "USB-SN:SN123" || !usb.SupportsKind(KindESCPOS) {
			t.Fatalf("unexpected USB identity/capabilities: %s", usb.Identify())
		}
	}
}

func TestLinuxUSBSymlinkResolution(t *testing.T) {
	// Valid udev symlink resolving to /dev/usb/lp1 is accepted.
	resolved, err := resolveLinuxUSBDevicePath("/dev/yaseir-usb-04b8-0202-SN123", func(string) (string, error) {
		return "/dev/usb/lp1", nil
	})
	if err != nil || resolved != "/dev/usb/lp1" {
		t.Fatalf("expected /dev/usb/lp1, got %q err=%v", resolved, err)
	}

	// Symlinks resolving outside /dev/usb/lp* must be rejected.
	for _, target := range []string{"/etc/passwd", "/dev/sda", "/dev/usb/hiddev0", "/tmp/lp0"} {
		if _, err := resolveLinuxUSBDevicePath("/dev/yaseir-usb-04b8-0202", func(string) (string, error) {
			return target, nil
		}); err == nil || !strings.Contains(err.Error(), "ERR_INVALID_USB_PATH") {
			t.Fatalf("expected ERR_INVALID_USB_PATH for target %q, got %v", target, err)
		}
	}

	// Missing device reports offline (not error) via real filepath.EvalSymlinks.
	missing := &USBPrinter{DevicePath: "/dev/usb/lp99999"}
	if _, err := missing.resolveDevicePath(); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("expected os.ErrNotExist for missing device, got %v", err)
	}
	if st := missing.Status(); st != "offline" {
		t.Fatalf("expected Status() == offline for missing USB device, got %q", st)
	}

	// Real symlink outside /dev/usb/lp* via filepath.EvalSymlinks is rejected.
	tmpDir := t.TempDir()
	realFile := filepath.Join(tmpDir, "target")
	if err := os.WriteFile(realFile, []byte("x"), 0600); err != nil {
		t.Fatal(err)
	}
	linkPath := filepath.Join(tmpDir, "link")
	if err := os.Symlink(realFile, linkPath); err != nil {
		t.Fatal(err)
	}
	if _, err := resolveLinuxUSBDevicePath("/dev/yaseir-usb-test", func(string) (string, error) {
		return filepath.EvalSymlinks(linkPath)
	}); err == nil || !strings.Contains(err.Error(), "ERR_INVALID_USB_PATH") {
		t.Fatalf("expected ERR_INVALID_USB_PATH for real symlink outside /dev/usb/lp*, got %v", err)
	}
}

type fakeUSBWriteCloser struct {
	buf         bytes.Buffer
	zeroWrite   bool
	closeErr    error
	closeCalled int
}

func (f *fakeUSBWriteCloser) Write(p []byte) (int, error) {
	if f.zeroWrite {
		return 0, nil
	}
	return f.buf.Write(p)
}

func (f *fakeUSBWriteCloser) Close() error {
	f.closeCalled++
	return f.closeErr
}

func TestLinuxUSBWriteHandlesCloseError(t *testing.T) {
	payload := []byte("ESC/POS test payload")

	// Kernel flush error on Close() must be surfaced as unknown outcome and not double-closed.
	w := &fakeUSBWriteCloser{closeErr: errors.New("input/output error")}
	err := writeUSBPayload(context.Background(), w, "/dev/usb/lp0", payload)
	if err == nil || !OutcomeUnknown(err) {
		t.Fatalf("expected OutcomeUnknown error on Close failure, got %v", err)
	}
	if w.closeCalled != 1 {
		t.Fatalf("expected Close() called once, got %d", w.closeCalled)
	}

	// Normal write + close succeeds.
	okW := &fakeUSBWriteCloser{}
	if err := writeUSBPayload(context.Background(), okW, "/dev/usb/lp0", payload); err != nil {
		t.Fatalf("expected nil error on clean write/close, got %v", err)
	}
	if okW.closeCalled != 1 || !bytes.Equal(okW.buf.Bytes(), payload) {
		t.Fatalf("unexpected write/close state: closeCalled=%d bytes=%q", okW.closeCalled, okW.buf.Bytes())
	}

	// Zero-progress write must terminate with OutcomeUnknown instead of looping forever.
	zeroW := &fakeUSBWriteCloser{zeroWrite: true}
	if err := writeUSBPayload(context.Background(), zeroW, "/dev/usb/lp0", payload); err == nil || !OutcomeUnknown(err) {
		t.Fatalf("expected OutcomeUnknown on zero-progress write, got %v", err)
	}
}

func TestParseCUPSQueueStatus(t *testing.T) {
	cases := []struct {
		name       string
		output     string
		err        error
		wantStatus string
		wantDetail string
	}{
		{
			name:       "idle",
			output:     "printer Receipt is idle.  enabled since Sat Dec 05 10:00:00 2026",
			wantStatus: "online",
			wantDetail: "cups_idle",
		},
		{
			name:       "printing",
			output:     "printer Receipt now printing Receipt-42.  enabled since Sat Dec 05 10:00:00 2026",
			wantStatus: "busy",
			wantDetail: "cups_printing",
		},
		{
			name:       "disabled",
			output:     "printer Receipt disabled since Sat Dec 05 10:00:00 2026 -\n\tPaused",
			wantStatus: "offline",
			wantDetail: "cups_disabled",
		},
		{
			name:       "does not exist",
			output:     "lpstat: The printer or class does not exist.",
			err:        errors.New("exit status 1"),
			wantStatus: "offline",
			wantDetail: "cups_queue_missing",
		},
		{
			name:       "invalid destination",
			output:     `lpstat: Invalid destination name in list "Receipt".`,
			err:        errors.New("exit status 1"),
			wantStatus: "offline",
			wantDetail: "cups_queue_missing",
		},
		{
			name:       "generic probe error",
			output:     "lpstat: Connection refused",
			err:        errors.New("exit status 1"),
			wantStatus: "unknown",
			wantDetail: "cups_probe_failed",
		},
		{
			name:       "fallback ready",
			output:     "printer Receipt accepting requests",
			wantStatus: "online",
			wantDetail: "cups_ready",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			st, detail := parseCUPSQueueStatus(tc.output, tc.err)
			if st != tc.wantStatus || detail != tc.wantDetail {
				t.Fatalf("parseCUPSQueueStatus(%q, %v) = (%q, %q), want (%q, %q)",
					tc.output, tc.err, st, detail, tc.wantStatus, tc.wantDetail)
			}
		})
	}
}
