package boxweb

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"math/big"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/yaseir-agent/agent/internal/agent"
	"github.com/yaseir-agent/agent/internal/config"
	"github.com/yaseir-agent/agent/internal/printer"
)

//go:embed ui.html
var uiHTML []byte

// Options configures the embedded local setup web portal used on headless
// Linux / Raspberry Pi appliances.
type Options struct {
	Addr         string
	ConfigPath   string
	PinFilePath  string
	GetAgent     func() *agent.Agent
	OnPaired     func()
}

const (
	maxJSONBodyBytes = 32 * 1024
	pinMaxFailures   = 5
	pinFailureWindow = 5 * time.Minute
	pinMaxTrackedIPs = 256
)

type pinAttemptState struct {
	count       int
	windowStart time.Time
}

// Server serves the offline bilingual setup UI and PIN-protected local API.
type Server struct {
	addr        string
	configPath  string
	pinFilePath string
	pin         string
	getAgent    func() *agent.Agent
	onPaired    func()
	httpServer  *http.Server

	pinMu       sync.Mutex
	pinAttempts map[string]pinAttemptState
}

// New initializes the setup server and ensures a 6-digit 0600 PIN file exists.
func New(opts Options) (*Server, error) {
	addr := strings.TrimSpace(opts.Addr)
	if addr == "" {
		return nil, errors.New("boxweb listen address is required")
	}
	pinFile := strings.TrimSpace(opts.PinFilePath)
	if pinFile == "" {
		if env := strings.TrimSpace(os.Getenv("YASEIR_BOX_PIN_FILE")); env != "" {
			pinFile = env
		} else {
			pinFile = filepath.Join(filepath.Dir(opts.ConfigPath), "box-pin")
		}
	}
	pin, err := loadOrCreatePIN(pinFile)
	if err != nil {
		return nil, fmt.Errorf("prepare boxweb PIN at %s: %w", pinFile, err)
	}

	s := &Server{
		addr:        addr,
		configPath:  opts.ConfigPath,
		pinFilePath: pinFile,
		pin:         pin,
		getAgent:    opts.GetAgent,
		onPaired:    opts.OnPaired,
		pinAttempts: make(map[string]pinAttemptState),
	}

	mux := http.NewServeMux()
	mux.HandleFunc("/", s.handleUI)
	mux.HandleFunc("/health", s.handleHealth)
	mux.HandleFunc("/api/status", s.requirePIN(s.handleStatus))
	mux.HandleFunc("/api/pair", s.requirePIN(s.handlePair))
	mux.HandleFunc("/api/printers/discover", s.requirePIN(s.handleDiscover))
	mux.HandleFunc("/api/printers/share", s.requirePIN(s.handleShare))
	mux.HandleFunc("/api/printers/test", s.requirePIN(s.handleTest))

	s.httpServer = &http.Server{
		Addr:              addr,
		Handler:           withSecurityHeaders(mux),
		MaxHeaderBytes:    16 << 10,
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      30 * time.Second,
		IdleTimeout:       60 * time.Second,
	}
	return s, nil
}

// Start runs the setup HTTP server until ctx is cancelled.
func (s *Server) Start(ctx context.Context) error {
	ln, err := net.Listen("tcp", s.addr)
	if err != nil {
		return fmt.Errorf("boxweb listen %s: %w", s.addr, err)
	}
	log.Printf("[boxweb] Setup portal listening on http://%s (PIN file: %s)", ln.Addr().String(), s.pinFilePath)

	go func() {
		<-ctx.Done()
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = s.httpServer.Shutdown(shutdownCtx)
	}()

	err = s.httpServer.Serve(ln)
	if err != nil && !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	return nil
}

func loadOrCreatePIN(path string) (string, error) {
	if raw, err := os.ReadFile(path); err == nil {
		if existing := strings.TrimSpace(string(raw)); len(existing) >= 6 {
			return existing, nil
		}
	}
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		return "", err
	}
	n, err := rand.Int(rand.Reader, big.NewInt(900000))
	if err != nil {
		return "", err
	}
	pin := fmt.Sprintf("%06d", n.Int64()+100000)
	if err := os.WriteFile(path, []byte(pin+"\n"), 0600); err != nil {
		return "", err
	}
	return pin, nil
}

func withSecurityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("X-Frame-Options", "DENY")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("Cache-Control", "no-store")
		next.ServeHTTP(w, r)
	})
}

func clientIP(r *http.Request) string {
	if host, _, err := net.SplitHostPort(strings.TrimSpace(r.RemoteAddr)); err == nil && host != "" {
		return host
	}
	if addr := strings.TrimSpace(r.RemoteAddr); addr != "" {
		return addr
	}
	return "unknown"
}

func (s *Server) pinRetryAfter(ip string, now time.Time) (int, bool) {
	s.pinMu.Lock()
	defer s.pinMu.Unlock()
	st, ok := s.pinAttempts[ip]
	if !ok {
		return 0, false
	}
	elapsed := now.Sub(st.windowStart)
	if elapsed >= pinFailureWindow {
		delete(s.pinAttempts, ip)
		return 0, false
	}
	if st.count < pinMaxFailures {
		return 0, false
	}
	remaining := pinFailureWindow - elapsed
	secs := int((remaining + time.Second - 1) / time.Second)
	if secs < 1 {
		secs = 1
	}
	return secs, true
}

func (s *Server) recordPINFailure(ip string, now time.Time) {
	s.pinMu.Lock()
	defer s.pinMu.Unlock()
	if st, ok := s.pinAttempts[ip]; ok {
		if now.Sub(st.windowStart) < pinFailureWindow {
			st.count++
			s.pinAttempts[ip] = st
			return
		}
		delete(s.pinAttempts, ip)
	}
	if len(s.pinAttempts) >= pinMaxTrackedIPs {
		var oldestIP string
		var oldestTime time.Time
		for k, v := range s.pinAttempts {
			if now.Sub(v.windowStart) >= pinFailureWindow {
				delete(s.pinAttempts, k)
				continue
			}
			if oldestIP == "" || v.windowStart.Before(oldestTime) {
				oldestIP = k
				oldestTime = v.windowStart
			}
		}
		if len(s.pinAttempts) >= pinMaxTrackedIPs && oldestIP != "" {
			delete(s.pinAttempts, oldestIP)
		}
	}
	s.pinAttempts[ip] = pinAttemptState{count: 1, windowStart: now}
}

func (s *Server) clearPINFailures(ip string) {
	s.pinMu.Lock()
	delete(s.pinAttempts, ip)
	s.pinMu.Unlock()
}

func (s *Server) requirePIN(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		ip := clientIP(r)
		now := time.Now()
		if retryAfter, locked := s.pinRetryAfter(ip, now); locked {
			w.Header().Set("Retry-After", strconv.Itoa(retryAfter))
			writeJSON(w, http.StatusTooManyRequests, map[string]string{"error": "too many invalid PIN attempts; try again later"})
			return
		}
		provided := strings.TrimSpace(r.Header.Get("X-Box-Pin"))
		if subtle.ConstantTimeCompare([]byte(provided), []byte(s.pin)) != 1 {
			s.recordPINFailure(ip, now)
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "invalid or missing X-Box-Pin"})
			return
		}
		s.clearPINFailures(ip)
		next(w, r)
	}
}

func (s *Server) handleUI(w http.ResponseWriter, r *http.Request) {
	if r.URL.Path != "/" {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(uiHTML)
}

func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "method not allowed"})
		return
	}
	hostname, _ := os.Hostname()
	paired := false
	if cfg, err := config.Load(s.configPath); err == nil && cfg != nil && cfg.Agent.ID != "" && cfg.Agent.Secret != "" {
		paired = true
	}
	writeJSON(w, http.StatusOK, map[string]interface{}{
		"ok":       true,
		"paired":   paired,
		"hostname": hostname,
		"os":       runtime.GOOS,
		"arch":     runtime.GOARCH,
		"version":  agent.AgentVersion,
	})
}

func (s *Server) handleStatus(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "method not allowed"})
		return
	}
	hostname, _ := os.Hostname()
	cfg, _ := config.Load(s.configPath)
	paired := cfg != nil && cfg.Agent.ID != "" && cfg.Agent.Secret != ""

	var printers []printer.DeviceInfo
	if s.getAgent != nil {
		if ag := s.getAgent(); ag != nil {
			printers = ag.ListPrinters()
		}
	}
	if len(printers) > 0 && cfg != nil {
		if annotated, err := printer.AnnotatePrinterVisibility(s.configPath, cfg, config.RegistryPath(s.configPath), printers); err == nil {
			printers = annotated
		}
	}

	serverURL := ""
	agentID := ""
	if cfg != nil {
		serverURL = cfg.Server.URL
		agentID = cfg.Agent.ID
	}
	writeJSON(w, http.StatusOK, map[string]interface{}{
		"paired":    paired,
		"hostname":  hostname,
		"os":        runtime.GOOS,
		"arch":      runtime.GOARCH,
		"version":   agent.AgentVersion,
		"serverUrl": serverURL,
		"agentId":   agentID,
		"printers":  printers,
	})
}

func (s *Server) handlePair(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "method not allowed"})
		return
	}
	var req struct {
		ServerURL   string `json:"serverUrl"`
		PairingCode string `json:"pairingCode"`
	}
	if err := decodeJSONBody(w, r, &req); err != nil {
		writeDecodeError(w, err)
		return
	}
	if err := agent.Register(req.ServerURL, req.PairingCode, s.configPath); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	if s.onPaired != nil {
		s.onPaired()
	}
	writeJSON(w, http.StatusOK, map[string]interface{}{"ok": true})
}

func (s *Server) currentAgent() *agent.Agent {
	if s.getAgent == nil {
		return nil
	}
	return s.getAgent()
}

func (s *Server) handleDiscover(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "method not allowed"})
		return
	}
	ag := s.currentAgent()
	if ag == nil {
		writeJSON(w, http.StatusConflict, map[string]string{"error": "agent must be paired before discovery"})
		return
	}
	res := ag.Discover()
	writeJSON(w, http.StatusOK, map[string]interface{}{
		"ok":       true,
		"printers": res.Printers,
	})
}

func (s *Server) handleShare(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "method not allowed"})
		return
	}
	ag := s.currentAgent()
	if ag == nil {
		writeJSON(w, http.StatusConflict, map[string]string{"error": "agent must be paired first"})
		return
	}
	var req struct {
		PrinterID string `json:"printerId"`
		Shared    bool   `json:"shared"`
	}
	if err := decodeJSONBody(w, r, &req); err != nil {
		writeDecodeError(w, err)
		return
	}
	cfg, err := config.Load(s.configPath)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	devices := ag.ListPrinters()
	selected, err := printer.SelectSharingPrinter(strings.TrimSpace(req.PrinterID), devices, cfg)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	known, err := printer.LocalSharingBindings(cfg, config.RegistryPath(s.configPath))
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	if err := config.SetPrinterVisibility(s.configPath, selected, known, req.Shared); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]interface{}{"ok": true, "printerId": req.PrinterID, "shared": req.Shared})
}

func (s *Server) handleTest(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "method not allowed"})
		return
	}
	ag := s.currentAgent()
	if ag == nil {
		writeJSON(w, http.StatusConflict, map[string]string{"error": "agent must be paired first"})
		return
	}
	var req struct {
		PrinterID string `json:"printerId"`
	}
	if err := decodeJSONBody(w, r, &req); err != nil {
		writeDecodeError(w, err)
		return
	}
	if err := ag.TestPrinter(strings.TrimSpace(req.PrinterID)); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]interface{}{"ok": true})
}

func decodeJSONBody(w http.ResponseWriter, r *http.Request, dst interface{}) error {
	r.Body = http.MaxBytesReader(w, r.Body, maxJSONBodyBytes)
	defer r.Body.Close()
	body, err := io.ReadAll(r.Body)
	if err != nil {
		return fmt.Errorf("read request body: %w", err)
	}
	if len(strings.TrimSpace(string(body))) == 0 {
		return errors.New("request body is empty")
	}
	if err := json.Unmarshal(body, dst); err != nil {
		return fmt.Errorf("invalid JSON: %w", err)
	}
	return nil
}

func writeDecodeError(w http.ResponseWriter, err error) {
	var maxBytesErr *http.MaxBytesError
	if errors.As(err, &maxBytesErr) {
		writeJSON(w, http.StatusRequestEntityTooLarge, map[string]string{"error": "request body too large"})
		return
	}
	writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
}

func writeJSON(w http.ResponseWriter, status int, payload interface{}) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}
