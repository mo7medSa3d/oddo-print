//go:build linux

package storage

import (
	"bytes"
	"path/filepath"
	"sync"
	"testing"
)

func TestLinuxCredentialSealRoundTripAndMigration(t *testing.T) {
	t.Setenv("YASEIR_STORAGE_KEY_FILE", filepath.Join(t.TempDir(), "storage.key"))

	secret := []byte("super-secret-agent-token-12345")
	sealed, err := platformEncrypt(secret)
	if err != nil {
		t.Fatalf("platformEncrypt failed: %v", err)
	}
	if !bytes.HasPrefix(sealed, []byte(linuxSealPrefix)) {
		t.Fatalf("expected prefix %q on sealed payload", linuxSealPrefix)
	}
	if bytes.Contains(sealed, secret) {
		t.Fatalf("sealed payload leaked plaintext secret")
	}

	plain, err := platformDecrypt(sealed)
	if err != nil {
		t.Fatalf("platformDecrypt failed: %v", err)
	}
	if !bytes.Equal(plain, secret) {
		t.Fatalf("round-trip mismatch: got %q, want %q", plain, secret)
	}

	// Tampered ciphertext must fail authentication.
	tampered := append([]byte(nil), sealed...)
	tampered[len(tampered)-1] ^= 0xff
	if _, err := platformDecrypt(tampered); err == nil {
		t.Fatalf("expected error on tampered sealed payload")
	}

	// Legacy unprefixed plaintext must still decrypt for seamless migration.
	legacy := []byte("legacy-unsealed-token")
	migrated, err := platformDecrypt(legacy)
	if err != nil || !bytes.Equal(migrated, legacy) {
		t.Fatalf("legacy plaintext migration failed: got (%q, %v)", migrated, err)
	}
}

func TestLinuxKeyfileConcurrentCreationConsistent(t *testing.T) {
	t.Setenv("YASEIR_STORAGE_KEY_FILE", filepath.Join(t.TempDir(), "storage.key"))

	const workers = 16
	sealed := make([][]byte, workers)
	errs := make([]error, workers)
	var wg sync.WaitGroup
	for i := 0; i < workers; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			sealed[idx], errs[idx] = platformEncrypt([]byte("shared-secret"))
		}(i)
	}
	wg.Wait()

	for i, err := range errs {
		if err != nil {
			t.Fatalf("worker %d encrypt failed: %v", i, err)
		}
		plain, decErr := platformDecrypt(sealed[i])
		if decErr != nil || string(plain) != "shared-secret" {
			t.Fatalf("worker %d ciphertext not decryptable with final key: (%q, %v)", i, plain, decErr)
		}
	}
}

func TestLinuxKeyfileFailsClosedOnUnusablePath(t *testing.T) {
	// Pointing YASEIR_STORAGE_KEY_FILE at a directory forces a keyfile error;
	// encryption must fail closed instead of falling back to /etc/machine-id.
	t.Setenv("YASEIR_STORAGE_KEY_FILE", t.TempDir())
	if _, err := platformEncrypt([]byte("secret")); err == nil {
		t.Fatalf("expected error when keyfile path is unusable")
	}
}
