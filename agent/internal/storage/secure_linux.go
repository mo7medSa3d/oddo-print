//go:build linux

package storage

import (
	"bytes"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
)

const linuxSealPrefix = "YASEIR-GCM-V1:"

// platformEncrypt seals credentials at rest on Linux using AES-256-GCM with a
// machine-bound key derived from /etc/machine-id and a 0600 local keyfile.
func platformEncrypt(data []byte) ([]byte, error) {
	key, err := deriveLinuxSealKey()
	if err != nil {
		return nil, fmt.Errorf("derive Linux storage key: %w", err)
	}
	block, err := aes.NewCipher(key[:])
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return nil, fmt.Errorf("generate nonce: %w", err)
	}
	sealed := gcm.Seal(nonce, nonce, data, []byte(linuxSealPrefix))
	out := make([]byte, 0, len(linuxSealPrefix)+len(sealed))
	out = append(out, linuxSealPrefix...)
	out = append(out, sealed...)
	return out, nil
}

// platformDecrypt unseals AES-256-GCM credentials on Linux. Pre-existing
// unprefixed credentials are returned as-is for seamless upgrade migration.
func platformDecrypt(data []byte) ([]byte, error) {
	prefix := []byte(linuxSealPrefix)
	if !bytes.HasPrefix(data, prefix) {
		out := make([]byte, len(data))
		copy(out, data)
		return out, nil
	}
	payload := data[len(prefix):]
	key, err := deriveLinuxSealKey()
	if err != nil {
		return nil, fmt.Errorf("derive Linux storage key: %w", err)
	}
	block, err := aes.NewCipher(key[:])
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	if len(payload) < gcm.NonceSize() {
		return nil, errors.New("corrupt sealed credential payload")
	}
	nonce := payload[:gcm.NonceSize()]
	ciphertext := payload[gcm.NonceSize():]
	plaintext, err := gcm.Open(nil, nonce, ciphertext, prefix)
	if err != nil {
		return nil, fmt.Errorf("unseal Linux credential: %w", err)
	}
	return plaintext, nil
}

func platformAtRestWarning() string {
	return ""
}

func deriveLinuxSealKey() ([32]byte, error) {
	machineID := readLinuxMachineID()
	localKey, err := loadOrCreateLinuxKeyfile()
	if err != nil {
		// Never fall back to /etc/machine-id alone: it is world-readable and
		// silently dropping localKey causes key drift once the keyfile recovers.
		return [32]byte{}, fmt.Errorf("load or create local keyfile: %w", err)
	}
	h := sha256.New()
	h.Write([]byte("yaseir-linux-seal-v1:"))
	h.Write([]byte(machineID))
	h.Write([]byte(":"))
	h.Write(localKey)
	var out [32]byte
	copy(out[:], h.Sum(nil))
	return out, nil
}

func readLinuxMachineID() string {
	for _, path := range []string{"/etc/machine-id", "/var/lib/dbus/machine-id"} {
		if raw, err := os.ReadFile(path); err == nil {
			if id := strings.TrimSpace(string(raw)); id != "" {
				return id
			}
		}
	}
	return ""
}

func resolveLinuxKeyfilePath() string {
	if env := strings.TrimSpace(os.Getenv("YASEIR_STORAGE_KEY_FILE")); env != "" {
		return env
	}
	if info, err := os.Stat("/var/lib/yaseir"); err == nil && info.IsDir() {
		return "/var/lib/yaseir/storage.key"
	}
	if home, err := os.UserHomeDir(); err == nil && home != "" {
		return filepath.Join(home, ".config", "yaseir", "storage.key")
	}
	return filepath.Join(os.TempDir(), "yaseir-storage.key")
}

func parseLinuxKeyfile(raw []byte) ([]byte, error) {
	trimmed := strings.TrimSpace(string(raw))
	if decoded, decErr := hex.DecodeString(trimmed); decErr == nil && len(decoded) >= 32 {
		return decoded, nil
	}
	if len(raw) >= 32 {
		return raw, nil
	}
	return nil, errors.New("corrupt Linux storage keyfile")
}

func loadOrCreateLinuxKeyfile() ([]byte, error) {
	path := resolveLinuxKeyfilePath()
	raw, err := os.ReadFile(path)
	if err == nil {
		return parseLinuxKeyfile(raw)
	}
	if !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}

	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0700); err != nil {
		return nil, err
	}
	secret := make([]byte, 32)
	if _, err := io.ReadFull(rand.Reader, secret); err != nil {
		return nil, err
	}
	encoded := []byte(hex.EncodeToString(secret) + "\n")

	tmpFile, err := os.CreateTemp(dir, ".storage.key-*.tmp")
	if err != nil {
		return nil, err
	}
	tmpPath := tmpFile.Name()
	defer os.Remove(tmpPath)

	if err := tmpFile.Chmod(0600); err != nil {
		_ = tmpFile.Close()
		return nil, err
	}
	if _, err := tmpFile.Write(encoded); err != nil {
		_ = tmpFile.Close()
		return nil, err
	}
	if err := tmpFile.Sync(); err != nil {
		_ = tmpFile.Close()
		return nil, err
	}
	if err := tmpFile.Close(); err != nil {
		return nil, err
	}
	if err := os.Link(tmpPath, path); err != nil {
		if errors.Is(err, os.ErrExist) {
			existing, readErr := os.ReadFile(path)
			if readErr != nil {
				return nil, readErr
			}
			return parseLinuxKeyfile(existing)
		}
		return nil, err
	}
	return secret, nil
}
