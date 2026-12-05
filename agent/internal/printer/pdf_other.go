//go:build !windows && !linux

package printer

import "context"

// platformPrintPDF has no native PDF backend on non-Windows/non-Linux hosts.
func platformPrintPDF(ctx context.Context, printerName, pdfPath string) error {
	_ = ctx
	_ = pdfPath
	return CapabilityMismatchf("embedded PDF printing requires the Windows or Linux CUPS printer backend (printer %q)", printerName)
}
