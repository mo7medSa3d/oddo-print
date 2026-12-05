//go:build linux

package printer

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"strings"
	"time"
	"unicode"
)

// platformPrintPDF submits a PDF file natively to a Linux CUPS queue via `lp`.
func platformPrintPDF(ctx context.Context, printerName, pdfPath string) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	queueName := strings.TrimSpace(printerName)
	if queueName == "" || queueName != printerName || strings.HasPrefix(queueName, "-") || strings.ContainsFunc(queueName, unicode.IsControl) {
		return fmt.Errorf("invalid CUPS printer queue name %q", printerName)
	}
	if strings.TrimSpace(pdfPath) == "" {
		return fmt.Errorf("PDF path is required")
	}
	lpPath, err := exec.LookPath("lp")
	if err != nil {
		return CapabilityMismatchf("CUPS `lp` binary not installed on this Linux host (printer %q)", queueName)
	}
	if err := runDispatchAdmission(ctx); err != nil {
		return err
	}

	printCtx, cancel := context.WithTimeout(ctx, 45*time.Second)
	defer cancel()
	cmd := exec.CommandContext(printCtx, lpPath, "-d", queueName, "--", pdfPath)
	cmd.Env = append(os.Environ(), "LC_ALL=C", "LANG=C")
	out, err := cmd.CombinedOutput()
	if err != nil {
		if printCtx.Err() != nil {
			return MarkUnknown("CUPS PDF lp -d %q timed out or cancelled after submission may have started: %v", queueName, err)
		}
		if msg := strings.TrimSpace(string(out)); msg != "" {
			return fmt.Errorf("CUPS PDF lp -d %q failed: %w (%s)", queueName, err, msg)
		}
		return fmt.Errorf("CUPS PDF lp -d %q failed: %w", queueName, err)
	}
	return nil
}
