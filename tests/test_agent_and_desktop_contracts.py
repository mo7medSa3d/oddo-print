"""Core contract tests for Go Print Agent and Tauri Desktop Manager."""
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


class TestAgentAndDesktopContracts(unittest.TestCase):
    def test_go_agent_critical_invariants(self):
        agent = (ROOT / "agent/internal/agent/agent.go").read_text(encoding="utf-8")
        queue = (ROOT / "agent/internal/queue/queue.go").read_text(encoding="utf-8")
        cleanup = (ROOT / "agent/internal/queue/cleanup.go").read_text(encoding="utf-8")
        guard = (ROOT / "agent/internal/license/guard.go").read_text(encoding="utf-8")
        cups = (ROOT / "agent/internal/printer/spooler_stub.go").read_text(encoding="utf-8")

        # SQLite crash-recovery durability
        self.assertIn("_journal_mode=WAL", queue)
        self.assertIn("_synchronous=FULL", queue)
        self.assertIn("db.SetMaxOpenConns(1)", queue)

        # Peripheral protocol resolution, WS revoke reset, bidirectional re-sharing
        self.assertIn("printer.WrapPeripheralCommands(printData, effectiveProtocol, profile)", agent)
        self.assertIn('directPayload["reSharedPrinterIds"] = reSharedIDs', agent)
        self.assertIn("a.wsConnected.Store(false)\n\t\t\tconnCancel()", agent)

        # SQLite NULL-safe cleanup, license persistence logging, CUPS timeout safety
        self.assertIn("last_error IS NOT NULL", cleanup)
        self.assertNotIn("_ = g.persistStateLocked()", guard)
        self.assertIn("MarkUnknown(", cups)

    def test_tauri_desktop_critical_invariants(self):
        cmds = (ROOT / "src-tauri/src/commands.rs").read_text(encoding="utf-8")
        agent_rs = (ROOT / "src-tauri/src/agent.rs").read_text(encoding="utf-8")
        paths = (ROOT / "src-tauri/src/paths.rs").read_text(encoding="utf-8")
        tauri_conf = (ROOT / "src-tauri/tauri.conf.json").read_text(encoding="utf-8")
        jobs = (ROOT / "src/desktop/pages/Jobs.tsx").read_text(encoding="utf-8")

        self.assertIn("spooler_passthrough_protocols", cmds)
        self.assertIn("pub async fn relaunch_as_admin(app: tauri::AppHandle)", cmds)
        self.assertIn(".connect_timeout(", cmds)
        self.assertIn(".timeout(", cmds)
        self.assertIn("Policy::none()", cmds)
        self.assertNotIn("pub fn control_service(", agent_rs)
        self.assertIn("refusing symlink manager dir", paths)
        self.assertIn("from_mode(0o700)", paths)
        self.assertIn("from_mode(0o600)", paths)
        self.assertIn('"freezePrototype": true', tauri_conf)
        self.assertIn("frame-ancestors 'none'", tauri_conf)
        self.assertIn('<bdi dir="ltr">', jobs)
        self.assertIn("s.startAgent", jobs)


if __name__ == "__main__":
    unittest.main()
