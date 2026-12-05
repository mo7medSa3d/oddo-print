//go:build linux

package printer

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

// discoverUSBPrinters enumerates Linux usblp character devices (/dev/usb/lp*)
// and enriches them with USB VID/PID/serial/product metadata from sysfs
// (/sys/class/usbmisc/lp*/device/..).
func discoverUSBPrinters() ([]DeviceInfo, error) {
	matches, err := filepath.Glob("/dev/usb/lp*")
	if err != nil {
		return nil, fmt.Errorf("glob /dev/usb/lp*: %w", err)
	}
	sort.Strings(matches)
	if len(matches) == 0 {
		return nil, nil
	}

	var devices []DeviceInfo
	for _, devPath := range matches {
		base := filepath.Base(devPath)
		vid, pid, serial, manufacturer, product, busLoc := readLinuxUSBSysfs(base)

		displayName := strings.TrimSpace(strings.TrimSpace(manufacturer + " " + product))
		if displayName == "" {
			if vid != "" && pid != "" {
				displayName = fmt.Sprintf("USB Printer %s:%s (%s)", vid, pid, base)
			} else {
				displayName = fmt.Sprintf("USB Printer (%s)", base)
			}
		}

		// Prefer stable udev symlink /dev/yaseir-usb-<vid>-<pid>-<serial> when present.
		endpoint := devPath
		if vid != "" && pid != "" {
			candidate := fmt.Sprintf("/dev/yaseir-usb-%s-%s", strings.ToLower(vid), strings.ToLower(pid))
			if serial != "" && serial != "0" {
				candidate += "-" + sanitizeFilename(serial)
			}
			if _, statErr := os.Stat(candidate); statErr == nil {
				endpoint = candidate
			}
		}

		proto := inferLinuxUSBProtocol(displayName, vid)
		printerType := "thermal"
		if proto == "zpl" || proto == "tspl" {
			printerType = "thermal"
		}

		caps := map[string]interface{}{
			"discovered_via": SourceUSB,
			"device_node":    devPath,
			"usb_location":   busLoc,
			"manufacturer":   manufacturer,
			"product":        product,
		}

		devices = append(devices, DeviceInfo{
			Name:           displayName,
			DisplayName:    displayName,
			PrinterType:    printerType,
			ConnectionType: "usb",
			Protocol:       proto,
			Endpoint:       endpoint,
			USBVID:         strings.ToLower(vid),
			USBPID:         strings.ToLower(pid),
			USBSerial:      serial,
			Status:         "online",
			Enabled:        true,
			Capabilities:   caps,
		})
	}
	log.Printf("[discovery] Linux USB discovery found %d usblp device(s)", len(devices))
	return devices, nil
}

// readLinuxUSBSysfs walks up from /sys/class/usbmisc/<lpN>/device to find the
// parent USB device directory exposing idVendor and idProduct.
func readLinuxUSBSysfs(lpName string) (vid, pid, serial, manufacturer, product, busLoc string) {
	devLink := filepath.Join("/sys/class/usbmisc", lpName, "device")
	resolved, err := filepath.EvalSymlinks(devLink)
	if err != nil {
		return "", "", "", "", "", ""
	}
	dir := resolved
	for i := 0; i < 4; i++ {
		v := readTrimmedSysfs(filepath.Join(dir, "idVendor"))
		p := readTrimmedSysfs(filepath.Join(dir, "idProduct"))
		if v != "" && p != "" {
			return v, p,
				readTrimmedSysfs(filepath.Join(dir, "serial")),
				readTrimmedSysfs(filepath.Join(dir, "manufacturer")),
				readTrimmedSysfs(filepath.Join(dir, "product")),
				filepath.Base(dir)
		}
		parent := filepath.Dir(dir)
		if parent == dir || parent == "/" || parent == "." {
			break
		}
		dir = parent
	}
	return "", "", "", "", "", ""
}

func readTrimmedSysfs(path string) string {
	raw, err := os.ReadFile(path)
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(raw))
}

func inferLinuxUSBProtocol(name, vid string) string {
	lower := strings.ToLower(name)
	v := strings.ToLower(strings.TrimSpace(vid))
	if strings.Contains(lower, "zebra") || v == "0a5f" {
		return "zpl"
	}
	if strings.Contains(lower, "tsc") || strings.Contains(lower, "xprinter") && strings.Contains(lower, "label") || v == "1203" {
		return "tspl"
	}
	return "escpos"
}

// USBPrinter writes raw ESC/POS, ZPL, TSPL, or raw payloads directly to a Linux
// usblp character device (/dev/usb/lp* or udev symlink /dev/yaseir-usb-*).
type USBPrinter struct {
	ID             string
	Name           string
	VID            uint16
	PID            uint16
	SerialNumber   string
	DevicePath     string
	USBLocation    string
	Protocol       string
	SupportsESCPOS bool
	Geometry       *Geometry
}

func (p *USBPrinter) Identify() string {
	if p.SerialNumber != "" && p.SerialNumber != "0" {
		return fmt.Sprintf("USB-SN:%s", p.SerialNumber)
	}
	if p.USBLocation != "" {
		return fmt.Sprintf("USB-LOC:%s", p.USBLocation)
	}
	return fmt.Sprintf("USB-VIDPID:%04x:%04x", p.VID, p.PID)
}

func isAllowedLinuxUSBPath(cleaned string) bool {
	return (filepath.Dir(cleaned) == "/dev/usb" && strings.HasPrefix(filepath.Base(cleaned), "lp")) ||
		(filepath.Dir(cleaned) == "/dev" && strings.HasPrefix(filepath.Base(cleaned), "yaseir-usb-"))
}

func resolveLinuxUSBDevicePath(rawPath string, evalSymlinks func(string) (string, error)) (string, error) {
	cleaned := filepath.Clean(strings.TrimSpace(rawPath))
	if !isAllowedLinuxUSBPath(cleaned) {
		return "", fmt.Errorf("ERR_INVALID_USB_PATH: refusing to write to non-printer path %q", rawPath)
	}
	resolved, err := evalSymlinks(cleaned)
	if err != nil {
		return "", fmt.Errorf("resolve Linux USB printer path %q: %w", rawPath, err)
	}
	resolved = filepath.Clean(resolved)
	if filepath.Dir(resolved) != "/dev/usb" || !strings.HasPrefix(filepath.Base(resolved), "lp") {
		return "", fmt.Errorf("ERR_INVALID_USB_PATH: refusing to write to %q (resolves to %q outside /dev/usb/lp*)", rawPath, resolved)
	}
	return resolved, nil
}

func (p *USBPrinter) resolveDevicePath() (string, error) {
	return resolveLinuxUSBDevicePath(p.DevicePath, filepath.EvalSymlinks)
}

func (p *USBPrinter) Print(ctx context.Context, data []byte) error {
	if len(data) == 0 {
		return fmt.Errorf("refusing to print empty payload")
	}
	if len(data) > maxPrintBytes {
		return fmt.Errorf("payload %d exceeds %d limit", len(data), maxPrintBytes)
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	if simulatedTransportAllowed() && p.DevicePath != "" && filepath.IsAbs(p.DevicePath) {
		if err := runDispatchAdmission(ctx); err != nil {
			return err
		}
		if err := os.WriteFile(p.DevicePath, data, 0600); err != nil {
			return fmt.Errorf("SIMULATED_TRANSPORT: USB write to %s failed: %w", p.DevicePath, err)
		}
		return fmt.Errorf("SIMULATED_TRANSPORT: USB diagnostic file written; no physical printer submission occurred")
	}

	devPath, err := p.resolveDevicePath()
	if err != nil {
		return err
	}
	if err := runDispatchAdmission(ctx); err != nil {
		return err
	}

	f, err := os.OpenFile(devPath, os.O_WRONLY, 0)
	if err != nil {
		return fmt.Errorf("open Linux USB printer %s (%s): %w", devPath, p.Identify(), err)
	}

	// Apply a bounded write deadline so a stalled thermal printer (out of paper
	// or cover open) never blocks the worker goroutine indefinitely.
	deadline := time.Now().Add(30 * time.Second)
	if ctxDeadline, ok := ctx.Deadline(); ok && ctxDeadline.Before(deadline) {
		deadline = ctxDeadline
	}
	_ = f.SetWriteDeadline(deadline)

	return writeUSBPayload(ctx, f, devPath, data)
}

func writeUSBPayload(ctx context.Context, w io.WriteCloser, devPath string, data []byte) error {
	closed := false
	defer func() {
		if !closed {
			_ = w.Close()
		}
	}()

	const chunkSize = 4096
	written := 0
	for written < len(data) {
		if err := ctx.Err(); err != nil {
			if written > 0 {
				return MarkUnknown("Linux USB write to %s cancelled after %d/%d bytes: %v", devPath, written, len(data), err)
			}
			return err
		}
		end := written + chunkSize
		if end > len(data) {
			end = len(data)
		}
		n, writeErr := w.Write(data[written:end])
		written += n
		if writeErr != nil {
			if written > 0 {
				return MarkUnknown("Linux USB write to %s failed after %d/%d bytes: %v", devPath, written, len(data), writeErr)
			}
			return fmt.Errorf("Linux USB write to %s failed: %w", devPath, writeErr)
		}
		if n == 0 {
			return MarkUnknown("Linux USB write to %s made zero progress after %d/%d bytes", devPath, written, len(data))
		}
	}
	// Check Close() explicitly: Linux usblp flushes kernel URBs on close and
	// surfaces EIO/ENODEV errors here.
	closed = true
	if err := w.Close(); err != nil {
		return MarkUnknown("Linux USB close/flush on %s failed after %d/%d bytes: %v", devPath, written, len(data), err)
	}
	return nil
}

func (p *USBPrinter) Test(ctx context.Context) error {
	if strings.EqualFold(strings.TrimSpace(p.Protocol), "escpos") {
		payload := []byte("\x1b@Yaseir Print Box - USB Test OK\n\n\n\x1dV\x41\x03")
		return p.Print(ctx, payload)
	}
	return p.Print(ctx, []byte("Yaseir Print Box - USB Test OK\n"))
}

func (p *USBPrinter) Status() string {
	devPath, err := p.resolveDevicePath()
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return "offline"
		}
		return "error"
	}
	info, err := os.Stat(devPath)
	if err != nil {
		if os.IsNotExist(err) {
			return "offline"
		}
		return "error"
	}
	if info.Mode()&os.ModeCharDevice == 0 {
		return "error"
	}
	return "online"
}

func (p *USBPrinter) SupportsKind(kind string) bool {
	proto := strings.ToLower(strings.TrimSpace(p.Protocol))
	switch NormalizeKind(kind) {
	case KindRaw:
		return proto == "raw" || proto == "escpos" || proto == "zpl" || proto == "tspl"
	case KindESCPOS:
		return proto == "escpos" && p.SupportsESCPOS
	case KindZPL:
		return proto == "zpl"
	case KindTSPL:
		return proto == "tspl"
	case KindLabel:
		return proto == "zpl" || proto == "tspl"
	case KindImage:
		return proto == "escpos" && rasterGeometryReady(p.Geometry)
	default:
		return false
	}
}

func (p *USBPrinter) PrintDocument(ctx context.Context, doc Document) error {
	if NormalizeKind(doc.Kind) == KindImage {
		data, err := prepareESCPOSImageForDispatch(ctx, p.Protocol, p.Geometry, doc)
		if err != nil {
			return fmt.Errorf("render image for USB printer: %w", err)
		}
		return p.Print(ctx, data)
	}
	if !p.SupportsKind(doc.Kind) {
		return CapabilityMismatchf("USB printer %s cannot render %s payloads", p.Name, NormalizeKind(doc.Kind))
	}
	return p.Print(ctx, doc.Data)
}

func (p *USBPrinter) PrinterGeometry(ctx context.Context) (*Geometry, error) {
	if err := p.Geometry.Validate(); err != nil {
		return nil, err
	}
	return p.Geometry, nil
}
