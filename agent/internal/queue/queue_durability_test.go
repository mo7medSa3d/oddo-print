package queue

import (
	"fmt"
	"path/filepath"
	"sync"
	"testing"
)

func TestQueueDurabilityPragmasAndLifecycle(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), "queue.db")
	q, err := New(dbPath)
	if err != nil {
		t.Fatalf("New(%q): %v", dbPath, err)
	}

	var journalMode string
	if err := q.db.QueryRow(`PRAGMA journal_mode`).Scan(&journalMode); err != nil {
		t.Fatalf("PRAGMA journal_mode: %v", err)
	}
	if journalMode != "wal" {
		t.Fatalf("journal_mode = %q, want %q", journalMode, "wal")
	}

	var busyTimeout int
	if err := q.db.QueryRow(`PRAGMA busy_timeout`).Scan(&busyTimeout); err != nil {
		t.Fatalf("PRAGMA busy_timeout: %v", err)
	}
	if busyTimeout != 5000 {
		t.Fatalf("busy_timeout = %d, want 5000", busyTimeout)
	}

	var synchronous int
	if err := q.db.QueryRow(`PRAGMA synchronous`).Scan(&synchronous); err != nil {
		t.Fatalf("PRAGMA synchronous: %v", err)
	}
	if synchronous < 2 {
		t.Fatalf("synchronous = %d, want >= 2 (FULL)", synchronous)
	}

	var foreignKeys int
	if err := q.db.QueryRow(`PRAGMA foreign_keys`).Scan(&foreignKeys); err != nil {
		t.Fatalf("PRAGMA foreign_keys: %v", err)
	}
	if foreignKeys != 1 {
		t.Fatalf("foreign_keys = %d, want 1", foreignKeys)
	}

	if stats := q.db.Stats(); stats.MaxOpenConnections != 1 {
		t.Fatalf("MaxOpenConnections = %d, want 1", stats.MaxOpenConnections)
	}

	// Enqueue -> claim (BeginPrint) -> terminal result -> persist across reopen -> ack.
	payload := []byte("ESC/POS receipt payload")
	if err := q.ReserveBeforeDispatch("job-1", "printer-1", payload, "claim-1"); err != nil {
		t.Fatalf("ReserveBeforeDispatch: %v", err)
	}
	if err := q.BeginPrint("job-1", "printer-1", payload, "claim-1", false); err != nil {
		t.Fatalf("BeginPrint: %v", err)
	}
	if err := q.UpdateTerminalResult("job-1", "success", "", "spool-42", "ipp", ""); err != nil {
		t.Fatalf("UpdateTerminalResult: %v", err)
	}

	// Concurrent writers must serialize cleanly without SQLITE_BUSY.
	var wg sync.WaitGroup
	errCh := make(chan error, 16)
	for i := 0; i < 16; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			id := fmt.Sprintf("concurrent-%d", idx)
			if err := q.Push(id, "printer-1", []byte("data")); err != nil {
				errCh <- err
			}
		}(i)
	}
	wg.Wait()
	close(errCh)
	for err := range errCh {
		t.Fatalf("concurrent Push failed: %v", err)
	}

	if err := q.Close(); err != nil {
		t.Fatalf("Close: %v", err)
	}

	// Reopen and verify durable terminal state + outbox + acknowledgement.
	q2, err := New(dbPath)
	if err != nil {
		t.Fatalf("reopen New(%q): %v", dbPath, err)
	}
	defer func() { _ = q2.Close() }()

	if !q2.IsProcessed("job-1") {
		t.Fatalf("expected job-1 to remain processed after reopen")
	}
	pending, err := q2.PendingTerminalReports(10)
	if err != nil {
		t.Fatalf("PendingTerminalReports: %v", err)
	}
	if len(pending) != 1 || pending[0].ID != "job-1" || pending[0].ClaimToken != "claim-1" || pending[0].SpoolerJobID != "spool-42" {
		t.Fatalf("unexpected pending terminal reports after reopen: %+v", pending)
	}

	if err := q2.ClearClaimToken("job-1", "claim-1"); err != nil {
		t.Fatalf("ClearClaimToken: %v", err)
	}
	pending, err = q2.PendingTerminalReports(10)
	if err != nil {
		t.Fatalf("PendingTerminalReports after ack: %v", err)
	}
	if len(pending) != 0 {
		t.Fatalf("expected 0 pending reports after ack, got %+v", pending)
	}
	if n, err := q2.CountByStatus("queued"); err != nil || n != 16 {
		t.Fatalf("CountByStatus(queued) = (%d, %v), want (16, nil)", n, err)
	}
}
