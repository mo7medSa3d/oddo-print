.PHONY: all build-agent build-cli release test vet clean linux linux-arm64 linux-amd64 resources

BINARY_AGENT=YaseirAgent.exe
BINARY_CLI=yaseir-agent-cli.exe

# Build-time pinned Ed25519 license public key (base64); optional for dev builds, required for release and linux.
LICENSE_PUBKEY_LDFLAG=$(if $(strip $(YASEIR_LICENSE_PUBLIC_KEY_B64)),-X github.com/yaseir-agent/agent/internal/license.PinnedPublicKeyB64=$(strip $(YASEIR_LICENSE_PUBLIC_KEY_B64)),)
BUILD_LDFLAGS=$(strip $(LICENSE_PUBKEY_LDFLAG))
RELEASE_LDFLAGS=$(strip -s -w $(LICENSE_PUBKEY_LDFLAG))

# Production flags: strip symbol/debug tables (-s -w) and remove local build
# paths (-trimpath) so shipped binaries are smaller and leak no build topology.
# NOTE: the agent links mattn/go-sqlite3 (CGO), so cross builds require a matching
# C cross-compiler (never CGO_ENABLED=0).
RELEASE_FLAGS=-trimpath -ldflags "$(RELEASE_LDFLAGS)"

all: build-agent build-cli

resources:
	cd cmd/agent && goversioninfo -64 -o resource_windows_amd64.syso versioninfo.json
	cd cmd/cli && goversioninfo -64 -o resource_windows_amd64.syso versioninfo.json

build-agent:
	go build $(if $(BUILD_LDFLAGS),-ldflags "$(BUILD_LDFLAGS)",) -o $(BINARY_AGENT) ./cmd/agent

build-cli:
	go build $(if $(BUILD_LDFLAGS),-ldflags "$(BUILD_LDFLAGS)",) -o $(BINARY_CLI) ./cmd/cli

release:
	@test -n "$(strip $(YASEIR_LICENSE_PUBLIC_KEY_B64))" || (echo "ERROR: YASEIR_LICENSE_PUBLIC_KEY_B64 must be set for release builds" >&2; exit 1)
	go build $(RELEASE_FLAGS) -o $(BINARY_AGENT) ./cmd/agent
	go build $(RELEASE_FLAGS) -o $(BINARY_CLI) ./cmd/cli

vet:
	go vet ./...

test: vet
	go test ./... -race -count=1

clean:
	rm -f $(BINARY_AGENT) $(BINARY_CLI) yaseir-agent-linux-* yaseir-agent-cli-linux-* odoo-agent-linux-arm64

# Cross-compilation for Raspberry Pi 64-bit (ARM64) — requires aarch64-linux-gnu-gcc.
linux-arm64:
	@test -n "$(strip $(YASEIR_LICENSE_PUBLIC_KEY_B64))" || (echo "ERROR: YASEIR_LICENSE_PUBLIC_KEY_B64 must be set for release builds" >&2; exit 1)
	CC=aarch64-linux-gnu-gcc CGO_ENABLED=1 GOOS=linux GOARCH=arm64 go build $(RELEASE_FLAGS) -o yaseir-agent-linux-arm64 ./cmd/agent
	CC=aarch64-linux-gnu-gcc CGO_ENABLED=1 GOOS=linux GOARCH=arm64 go build $(RELEASE_FLAGS) -o yaseir-agent-cli-linux-arm64 ./cmd/cli

# Native or cross compilation for Linux x86_64 (AMD64).
linux-amd64:
	@test -n "$(strip $(YASEIR_LICENSE_PUBLIC_KEY_B64))" || (echo "ERROR: YASEIR_LICENSE_PUBLIC_KEY_B64 must be set for release builds" >&2; exit 1)
	CGO_ENABLED=1 GOOS=linux GOARCH=amd64 go build $(RELEASE_FLAGS) -o yaseir-agent-linux-amd64 ./cmd/agent
	CGO_ENABLED=1 GOOS=linux GOARCH=amd64 go build $(RELEASE_FLAGS) -o yaseir-agent-cli-linux-amd64 ./cmd/cli

# Backward-compatible alias
linux: linux-arm64
