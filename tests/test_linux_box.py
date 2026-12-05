import re
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


class TestLinuxPrintBox(unittest.TestCase):
    def test_build_tag_mutual_exclusion(self):
        pairs = [
            (
                ROOT / "agent/internal/printer/usb_linux.go",
                ROOT / "agent/internal/printer/usb_other.go",
            ),
            (
                ROOT / "agent/internal/printer/pdf_linux.go",
                ROOT / "agent/internal/printer/pdf_other.go",
            ),
            (
                ROOT / "agent/internal/storage/secure_linux.go",
                ROOT / "agent/internal/storage/secure_posix.go",
            ),
        ]
        for linux_file, other_file in pairs:
            linux_head = linux_file.read_text(encoding="utf-8").splitlines()[0].strip()
            other_head = other_file.read_text(encoding="utf-8").splitlines()[0].strip()
            self.assertEqual(linux_head, "//go:build linux", f"{linux_file} must target linux")
            self.assertEqual(
                other_head,
                "//go:build !windows && !linux",
                f"{other_file} must exclude both windows and linux",
            )

    def test_linux_printer_and_storage_invariants(self):
        usb_linux = (ROOT / "agent/internal/printer/usb_linux.go").read_text(encoding="utf-8")
        for sym in [
            "func discoverUSBPrinters()",
            "type USBPrinter struct",
            "func (p *USBPrinter) Print(",
            "func (p *USBPrinter) Status()",
            "MarkUnknown(",
            "/dev/usb/lp",
            "/dev/yaseir-usb-",
            "/sys/class/usbmisc",
        ]:
            self.assertIn(sym, usb_linux)

        pdf_linux = (ROOT / "agent/internal/printer/pdf_linux.go").read_text(encoding="utf-8")
        self.assertIn("func platformPrintPDF(", pdf_linux)
        self.assertIn("MarkUnknown(", pdf_linux)
        self.assertIn('"-d", queueName', pdf_linux)

        spooler_stub = (ROOT / "agent/internal/printer/spooler_stub.go").read_text(encoding="utf-8")
        self.assertIn("probeCUPSQueueStatus(", spooler_stub)
        self.assertIn('"lpstat"', spooler_stub)

        factory = (ROOT / "agent/internal/printer/factory.go").read_text(encoding="utf-8")
        self.assertIn("isAllowedDirectUSBEndpoint(", factory)
        self.assertIn('runtime.GOOS == "linux"', factory)

        secure_linux = (ROOT / "agent/internal/storage/secure_linux.go").read_text(encoding="utf-8")
        for sym in [
            "func platformEncrypt(",
            "func platformDecrypt(",
            "func platformAtRestWarning()",
            "cipher.NewGCM(",
            "YASEIR-GCM-V1:",
            "/etc/machine-id",
            "0600",
        ]:
            self.assertIn(sym, secure_linux)

    def test_boxweb_security_and_offline_ui(self):
        server = (ROOT / "agent/internal/boxweb/server.go").read_text(encoding="utf-8")
        for sym in [
            "//go:embed ui.html",
            "subtle.ConstantTimeCompare",
            "X-Box-Pin",
            "X-Content-Type-Options",
            "X-Frame-Options",
            "/health",
            "/api/pair",
            "/api/printers/discover",
            "/api/printers/share",
            "/api/printers/test",
            "0600",
        ]:
            self.assertIn(sym, server)

        ui = (ROOT / "agent/internal/boxweb/ui.html").read_text(encoding="utf-8")
        self.assertNotRegex(ui, r"<(script|link)[^>]+https?://", "boxweb UI must work 100% offline with zero external CDNs")
        self.assertIn('dir="rtl"', ui)
        self.assertIn("X-Box-Pin", ui)

        main_go = (ROOT / "agent/cmd/agent/main.go").read_text(encoding="utf-8")
        self.assertIn('"box-web"', main_go)
        self.assertIn("YASEIR_BOX_WEB_ADDR", main_go)
        self.assertIn("boxweb.New(", main_go)

    def test_linux_packaging_scripts_and_ci(self):
        box_dir = ROOT / "packaging/linux-box"
        scripts = sorted(box_dir.glob("*.sh"))
        self.assertGreaterEqual(len(scripts), 3)
        for sh in scripts:
            res = subprocess.run(["bash", "-n", str(sh)], capture_output=True, text=True)
            self.assertEqual(res.returncode, 0, f"bash -n failed for {sh.name}: {res.stderr}")

        svc = (box_dir / "yaseir-agent.service").read_text(encoding="utf-8")
        for directive in [
            "User=yaseir",
            "SupplementaryGroups=lp dialout",
            "NoNewPrivileges=true",
            "ProtectSystem=strict",
            "YASEIR_BOX_WEB_ADDR=",
        ]:
            self.assertIn(directive, svc)

        rules = (box_dir / "99-yaseir-printers.rules").read_text(encoding="utf-8")
        self.assertIn("yaseir-usb-", rules)
        self.assertIn('GROUP="lp"', rules)

        makefile = (ROOT / "agent/Makefile").read_text(encoding="utf-8")
        self.assertIn("linux-arm64:", makefile)
        self.assertIn("linux-amd64:", makefile)

        ci = (ROOT / ".github/workflows/build-linux.yml").read_text(encoding="utf-8")
        self.assertIn("contents: read", ci)
        self.assertNotRegex(ci, r"uses:\s+actions/[a-z-]+@v\d+", "GitHub Actions must be SHA-pinned")


if __name__ == "__main__":
    unittest.main()
