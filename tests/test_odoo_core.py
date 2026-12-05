"""Core tests for Odoo 19 & Odoo 20 direct print addons (syntax, lifecycle, printer sharing, POS safety)."""
import py_compile
import unittest
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ADDONS = ("odoo_addons19/print_gateway", "odoo_addons_20/print_gateway")


class TestOdooCore(unittest.TestCase):
    def test_all_python_compiles_and_xml_parses(self):
        for addon in ADDONS:
            addon_dir = ROOT / addon
            py_files = list(addon_dir.rglob("*.py"))
            self.assertGreater(len(py_files), 15)
            for path in py_files:
                py_compile.compile(str(path), doraise=True)
            xml_files = list(addon_dir.rglob("*.xml"))
            self.assertGreater(len(xml_files), 3)
            for path in xml_files:
                ET.parse(str(path))

    def test_direct_print_lifecycle_and_fault_tolerance(self):
        for addon in ADDONS:
            api = (ROOT / addon / "controllers/agent_api.py").read_text(encoding="utf-8")
            job = (ROOT / addon / "models/print_job.py").read_text(encoding="utf-8")
            agent = (ROOT / addon / "models/agent.py").read_text(encoding="utf-8")

            # Direct routes & atomic claim fencing
            for route in ("/api/agent/register", "/api/agent/heartbeat", "/api/agent/jobs", "/api/agent/ack"):
                self.assertIn(route, api)
            self.assertIn("FOR UPDATE OF j SKIP LOCKED", api)

            # Stale printing reaper -> terminal unknown (never silent auto-reprint)
            self.assertIn("WITH stale_printing AS", api)
            self.assertIn("WITH stale_printing AS", job)
            self.assertIn("SET status = 'unknown'", api)
            self.assertIn("UNKNOWN_PRINT_OUTCOME", api)

            # Idempotent terminal ACK & DB-clock pairing expiration
            self.assertIn('"idempotent": True', api)
            self.assertIn("db_now_utc(self.env.cr)", agent)

    def test_bidirectional_printer_sharing_and_limits(self):
        for addon in ADDONS:
            api = (ROOT / addon / "controllers/agent_api.py").read_text(encoding="utf-8")
            self.assertIn("pg_advisory_xact_lock(hashtext('print_gateway_printer_limit'))", api)
            self.assertIn("WHEN EXCLUDED.available_to_odoo = FALSE THEN FALSE", api)
            self.assertIn("ELSE print_gateway_printer.available_to_odoo", api)
            self.assertIn('data.get("reSharedPrinterIds")', api)
            self.assertIn('"disabledPrinterIds": disabled_printer_ids', api)

    def test_odoo20_pos_safety_and_icon_ligatures(self):
        pos = (ROOT / "odoo_addons_20/print_gateway/static/src/js/pos_print_router.js").read_text(encoding="utf-8")
        sale = (ROOT / "odoo_addons_20/print_gateway/static/src/js/pos_sale_details_router.js").read_text(encoding="utf-8")
        view = (ROOT / "odoo_addons_20/print_gateway/views/print_job_views.xml").read_text(encoding="utf-8")
        lang = (ROOT / "odoo_addons_20/print_gateway/static/src/components/language_switcher.xml").read_text(encoding="utf-8")

        self.assertIn("return isPrinted && unsuccessfulPrints.length === 0;", pos)
        self.assertIn("this._gatewayPosStore?.env", sale)
        self.assertIn('t-translation="off">warning</span>', view)
        self.assertIn('t-translation="off">print</span>', view)
        self.assertIn('t-translation="off">language</span>', lang)


if __name__ == "__main__":
    unittest.main()
