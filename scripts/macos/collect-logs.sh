#!/bin/sh
# Collects what we need to see why RoadRaven misbehaves on a Mac (docs/mac-test-kit.md):
#
#   curl -fsSL https://raw.githubusercontent.com/Shuffzord/RoadRaven/master/scripts/macos/collect-logs.sh | sh
#
# Writes RoadRaven-report.txt to the Desktop and sends nothing. It holds the Mac
# model and macOS version, the state of the app, its logs and its crash reports.
# No roadmap contents; your user name is replaced by "~".
set -u

app="/Applications/RoadRaven.app"
[ -d "$app" ] || app="$HOME/Applications/RoadRaven.app"
report="$HOME/Desktop/RoadRaven-report.txt"

section() {
	echo
	echo "===== $1"
	shift
	"$@" 2>&1 || true
}

crashes() {
	find "$HOME/Library/Logs/DiagnosticReports" \( -iname "*cottontail*" -o -iname "*roadraven*" \) -mtime -14 2>/dev/null |
		sort | tail -n 3 | while IFS= read -r file; do
		echo "--- $file"
		head -c 60000 "$file"
		echo
	done
}

collect() {
	section "macOS" sw_vers
	section "Mac" sysctl -n hw.model machdep.cpu.brand_string hw.memsize
	section "Installed version" cat "$app/Contents/Resources/version.json"
	section "Signature" codesign --verify --deep --strict --verbose=1 "$app"
	section "Marks on the app" xattr "$app"
	section "Displays" system_profiler SPDisplaysDataType
	section "Running" pgrep -fl "$app"
	section "Event API" curl -s -m 3 http://127.0.0.1:47921/
	section "App data" ls -la "$HOME/Library/Application Support/RoadRaven"
	section "Log" tail -n 400 "$HOME/Library/Logs/RoadRaven/roadraven.log"
	section "Log of the start before" tail -n 400 "$HOME/Library/Logs/RoadRaven/roadraven.log.1"
	section "Crash reports" crashes
}

main() {
	[ "$(uname -s)" = "Darwin" ] || {
		echo "This is for macOS only." >&2
		exit 1
	}
	# LC_ALL=C: a log may hold bytes that are no valid text, where sed would stop.
	collect | LC_ALL=C sed -e "s|$HOME|~|g" -e "s|$(id -un)|~|g" >"$report"
	echo "Done: RoadRaven-report.txt is on your Desktop. Please send that file back."
	open -R "$report"
}

main
