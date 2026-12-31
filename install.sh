#!/bin/sh
# RoadRaven installer for Linux x64 and macOS (Apple Silicon and Intel).
#
#   curl -fsSL https://raw.githubusercontent.com/Shuffzord/RoadRaven/master/install.sh | sh
#
# Downloads the latest release, verifies it against that release's SHA256SUMS,
# then installs it for this user, without sudo: on Linux under ~/.local/share,
# on macOS as RoadRaven.app in /Applications (~/Applications if that folder is
# not writable).
#
#   ROADRAVEN_VERSION=v0.8.0   install a specific release instead of the latest
#   ROADRAVEN_BASE_URL=<url>   download from a mirror (tests/release/install-script.test.ts)
set -eu

releases="https://github.com/Shuffzord/RoadRaven/releases"

fail() {
	echo "install.sh: $*" >&2
	exit 1
}

need() {
	for tool in "$@"; do
		command -v "$tool" >/dev/null 2>&1 || fail "missing required tool: $tool"
	done
}

# Leaves the verified asset in $tmp, which is also the current directory.
download() {
	asset="$1"
	if [ -n "${ROADRAVEN_BASE_URL:-}" ]; then
		base="$ROADRAVEN_BASE_URL"
	elif [ -n "${ROADRAVEN_VERSION:-}" ]; then
		base="$releases/download/$ROADRAVEN_VERSION"
	else
		base="$releases/latest/download"
	fi

	tmp="$(mktemp -d)"
	trap cleanup EXIT
	cd "$tmp"

	echo "Downloading $asset ..."
	curl -fL --progress-bar -o "$asset" "$base/$asset" || fail "download failed: $base/$asset"
	curl -fsSL -o SHA256SUMS "$base/SHA256SUMS" || fail "download failed: $base/SHA256SUMS"

	# Check only our asset's line. A missing line must fail: `sha256sum -c` on
	# an empty list would otherwise "pass" without verifying anything.
	grep "  $asset\$" SHA256SUMS >expected || fail "$asset is not listed in SHA256SUMS"
	$sha256 -c expected >/dev/null 2>&1 || fail "checksum mismatch for $asset - refusing to install"
}

cleanup() {
	if [ -n "${mounted:-}" ]; then hdiutil detach -quiet -force "$mounted" || true; fi
	rm -rf "$tmp"
}

install_linux() {
	[ "$(uname -m)" = "x86_64" ] || fail "only x86_64 builds are published for Linux"
	need curl tar sha256sum
	sha256="sha256sum"
	download "linux-x64-RoadRaven-Setup.tar.gz"
	tar -xzf "$asset"
	chmod +x ./installer
	./installer
}

install_macos() {
	need curl shasum hdiutil ditto
	sha256="shasum -a 256"
	# What Electrobun 2.0.8's libraries are built for (their minos is 14.0).
	macos="$(sw_vers -productVersion)"
	[ "${macos%%.*}" -ge 14 ] || fail "RoadRaven needs macOS 14 or newer, this is $macos"
	# Not `uname -m`: it says x86_64 in a Rosetta terminal on Apple Silicon.
	if [ "$(sysctl -n hw.optional.arm64 2>/dev/null || true)" = "1" ]; then arch=arm64; else arch=x64; fi

	apps="/Applications"
	if [ ! -w "$apps" ]; then
		apps="$HOME/Applications"
		mkdir -p "$apps"
	fi
	app="$apps/RoadRaven.app"
	# Any copy, also one started from the .dmg: two cannot run side by side.
	if pgrep -f "RoadRaven\.app/Contents/MacOS/" >/dev/null 2>&1; then
		fail "RoadRaven is running. Quit it (Cmd+Q), then run this again."
	fi
	if [ -e "$app" ] && [ ! -O "$app" ]; then
		fail "$app was installed by another user of this Mac. Move it to the Trash in Finder (macOS asks for a password), then run this again."
	fi

	download "macos-$arch-RoadRaven.dmg"
	mkdir mnt
	hdiutil attach -quiet -nobrowse -readonly -mountpoint "$tmp/mnt" "$asset" || fail "could not open $asset"
	mounted="$tmp/mnt"
	[ -d mnt/RoadRaven.app ] || fail "RoadRaven.app is not in $asset"

	# Copy next to the old app first, so a failed copy leaves that one working.
	rm -rf "$app.new"
	ditto mnt/RoadRaven.app "$app.new"
	# The app is not signed by an Apple-registered developer. macOS blocks such
	# an app only when it carries the quarantine mark a browser puts on a
	# download. curl sets none; this covers a terminal that adds its own.
	xattr -dr com.apple.quarantine "$app.new" 2>/dev/null || true
	rm -rf "$app"
	mv "$app.new" "$app"

	echo "Installed $app"
	open "$app"
}

# Everything runs from main(), called on the last line, so a download that is
# cut off mid-way under `curl | sh` executes nothing instead of half a script.
main() {
	case "$(uname -s)" in
	Linux) install_linux ;;
	Darwin) install_macos ;;
	*) fail "only Linux and macOS are supported here (Windows: see the README)" ;;
	esac
}

main
