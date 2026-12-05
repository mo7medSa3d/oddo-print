//go:build !windows && !linux

package storage

// platformEncrypt/platformDecrypt are an identity transform on non-Windows,
// non-Linux platforms: the store file holds base64-framed secrets protected
// ONLY by 0600/0700 filesystem DACL (see secure.go SaveSecret).
func platformEncrypt(data []byte) ([]byte, error) {
	out := make([]byte, len(data))
	copy(out, data)
	return out, nil
}

func platformDecrypt(data []byte) ([]byte, error) {
	out := make([]byte, len(data))
	copy(out, data)
	return out, nil
}

// platformAtRestWarning describes residual at-rest risk operators accept by
// deploying on this platform.
func platformAtRestWarning() string {
	return "agent credential stored with filesystem permissions only (no sealed storage on this platform); use full-disk encryption and restrict host access"
}
