package boxweb

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

func TestBoxWebAuthAndEndpoints(t *testing.T) {
	dir := t.TempDir()
	cfgPath := filepath.Join(dir, "config.yaml")
	pinPath := filepath.Join(dir, "box-pin")

	srv, err := New(Options{
		Addr:        "127.0.0.1:0",
		ConfigPath:  cfgPath,
		PinFilePath: pinPath,
	})
	if err != nil {
		t.Fatalf("boxweb.New failed: %v", err)
	}

	rawPin, err := os.ReadFile(pinPath)
	if err != nil {
		t.Fatalf("PIN file not created: %v", err)
	}
	pin := strings.TrimSpace(string(rawPin))
	if len(pin) != 6 {
		t.Fatalf("expected 6-digit PIN, got %q", pin)
	}

	// 1. GET / serves offline bilingual UI with security headers.
	rec := httptest.NewRecorder()
	srv.httpServer.Handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/", nil))
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "Yaseir Print Box") {
		t.Fatalf("unexpected UI response: code=%d", rec.Code)
	}
	if rec.Header().Get("X-Frame-Options") != "DENY" || rec.Header().Get("X-Content-Type-Options") != "nosniff" {
		t.Fatalf("missing security headers on UI response")
	}

	// 2. GET /health is unauthenticated for systemd/updater checks.
	rec = httptest.NewRecorder()
	srv.httpServer.Handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/health", nil))
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"ok":true`) {
		t.Fatalf("unexpected /health response: code=%d body=%s", rec.Code, rec.Body.String())
	}

	// 3. /api/status rejects missing or invalid X-Box-Pin with 401.
	rec = httptest.NewRecorder()
	srv.httpServer.Handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/status", nil))
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 without PIN, got %d", rec.Code)
	}

	// 4. /api/status succeeds with valid X-Box-Pin.
	req := httptest.NewRequest(http.MethodGet, "/api/status", nil)
	req.Header.Set("X-Box-Pin", pin)
	rec = httptest.NewRecorder()
	srv.httpServer.Handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"paired":false`) {
		t.Fatalf("expected 200 paired:false with valid PIN, got code=%d body=%s", rec.Code, rec.Body.String())
	}
}

func TestBoxWebUIAccessibilityAndOfflineContract(t *testing.T) {
	dir := t.TempDir()
	srv, err := New(Options{
		Addr:        "127.0.0.1:0",
		ConfigPath:  filepath.Join(dir, "config.yaml"),
		PinFilePath: filepath.Join(dir, "box-pin"),
	})
	if err != nil {
		t.Fatalf("boxweb.New failed: %v", err)
	}

	rec := httptest.NewRecorder()
	srv.httpServer.Handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 for /, got %d", rec.Code)
	}
	body := rec.Body.String()

	// Zero external CDN script/link tags.
	cdnRe := regexp.MustCompile(`(?i)<(script|link)[^>]+https?://`)
	if cdnRe.MatchString(body) {
		t.Fatalf("embedded UI must not reference external CDN scripts or stylesheets")
	}

	// Design tokens, theme support, RTL/LTR, WCAG 2.2 AA, and API contract checks.
	required := []string{
		`dir="rtl"`,
		`:root[data-theme="dark"]`,
		`#F5F7FA`,
		`#0953DE`,
		`#0E1116`,
		`prefers-color-scheme: dark`,
		`prefers-reduced-motion: reduce`,
		`:focus-visible`,
		`min-height: 44px`,
		`aria-live="polite"`,
		`href="#main-content"`,
		`<header`,
		`<main`,
		`<section`,
		`tabular-nums`,
		`X-Box-Pin`,
		`Retry-After`,
		`/health`,
		`/api/status`,
		`/api/pair`,
		`/api/printers/discover`,
		`/api/printers/share`,
		`/api/printers/test`,
	}
	for _, token := range required {
		if !strings.Contains(body, token) {
			t.Errorf("embedded UI missing required token: %s", token)
		}
	}

	if strings.Contains(body, "transition: all") {
		t.Errorf("embedded UI must use explicit transition properties, not 'transition: all'")
	}
}

func TestBoxWebPINRateLimit(t *testing.T) {
	dir := t.TempDir()
	srv, err := New(Options{
		Addr:        "127.0.0.1:0",
		ConfigPath:  filepath.Join(dir, "config.yaml"),
		PinFilePath: filepath.Join(dir, "box-pin"),
	})
	if err != nil {
		t.Fatalf("boxweb.New failed: %v", err)
	}

	attackerAddr := "192.168.1.10:40001"
	for i := 0; i < pinMaxFailures; i++ {
		req := httptest.NewRequest(http.MethodGet, "/api/status", nil)
		req.RemoteAddr = attackerAddr
		req.Header.Set("X-Box-Pin", "000000")
		rec := httptest.NewRecorder()
		srv.httpServer.Handler.ServeHTTP(rec, req)
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("attempt %d: expected 401, got %d", i+1, rec.Code)
		}
	}

	// Next attempt from same IP is locked out with 429 even if PIN is valid.
	req := httptest.NewRequest(http.MethodGet, "/api/status", nil)
	req.RemoteAddr = "192.168.1.10:40099"
	req.Header.Set("X-Box-Pin", srv.pin)
	rec := httptest.NewRecorder()
	srv.httpServer.Handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusTooManyRequests {
		t.Fatalf("expected 429 after %d failed attempts, got %d", pinMaxFailures, rec.Code)
	}
	if rec.Header().Get("Retry-After") == "" {
		t.Fatalf("expected Retry-After header on 429 response")
	}

	// Different IP is unaffected and succeeds with valid PIN.
	otherReq := httptest.NewRequest(http.MethodGet, "/api/status", nil)
	otherReq.RemoteAddr = "192.168.1.11:50001"
	otherReq.Header.Set("X-Box-Pin", srv.pin)
	otherRec := httptest.NewRecorder()
	srv.httpServer.Handler.ServeHTTP(otherRec, otherReq)
	if otherRec.Code != http.StatusOK {
		t.Fatalf("expected 200 from unaffected IP, got %d", otherRec.Code)
	}

	// Tracked IP map stays bounded under distinct-IP flood.
	for i := 0; i < pinMaxTrackedIPs+30; i++ {
		floodReq := httptest.NewRequest(http.MethodGet, "/api/status", nil)
		floodReq.RemoteAddr = fmt.Sprintf("10.0.%d.%d:1234", i/256, i%256)
		floodReq.Header.Set("X-Box-Pin", "000000")
		floodRec := httptest.NewRecorder()
		srv.httpServer.Handler.ServeHTTP(floodRec, floodReq)
	}
	srv.pinMu.Lock()
	tracked := len(srv.pinAttempts)
	srv.pinMu.Unlock()
	if tracked > pinMaxTrackedIPs {
		t.Fatalf("tracked IPs exceeded cap: got %d, max %d", tracked, pinMaxTrackedIPs)
	}
}

func TestBoxWebLimitsAndOversizedBody(t *testing.T) {
	dir := t.TempDir()
	srv, err := New(Options{
		Addr:        "127.0.0.1:0",
		ConfigPath:  filepath.Join(dir, "config.yaml"),
		PinFilePath: filepath.Join(dir, "box-pin"),
	})
	if err != nil {
		t.Fatalf("boxweb.New failed: %v", err)
	}

	if srv.httpServer.MaxHeaderBytes != 16<<10 {
		t.Fatalf("expected MaxHeaderBytes=%d, got %d", 16<<10, srv.httpServer.MaxHeaderBytes)
	}

	oversized := `{"serverUrl":"https://erp.example.com","pairingCode":"` + strings.Repeat("A", maxJSONBodyBytes+64) + `"}`
	req := httptest.NewRequest(http.MethodPost, "/api/pair", strings.NewReader(oversized))
	req.RemoteAddr = "192.168.1.20:5555"
	req.Header.Set("X-Box-Pin", srv.pin)
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	srv.httpServer.Handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("expected 413 for oversized body, got code=%d body=%s", rec.Code, rec.Body.String())
	}
}
