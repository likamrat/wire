# WIRE setup and start inside WSL, run by the WIRE Copilot plugin.
# Usage: bash wire-wsl.sh setup <repository> <port> | bash wire-wsl.sh start
set -euo pipefail
mode="${1:-}"; repository="${2:-}"; port="${3:-}"
share="${XDG_DATA_HOME:-$HOME/.local/share}"
base="$share/WorkIQEvidence"; installation="$base/installation-main"; store="$base/data"
tools="$share/WIRE"; binding="$tools/copilot-wsl.json"; log="$tools/wire.log"
say() { echo "WIRE-SETUP: $1"; }
fail() { echo "WIRE-SETUP-ERROR: $1" >&2; exit 1; }

node_major() { "$1" --version 2>/dev/null | sed -n 's/^v\([0-9]*\)\..*/\1/p'; }

find_node() {
  if command -v node >/dev/null && [ "$(node_major "$(command -v node)")" -ge 24 ] 2>/dev/null; then command -v node; return; fi
  for candidate in "$tools"/node/*/bin/node; do
    [ -x "$candidate" ] && [ "$(node_major "$candidate")" -ge 24 ] 2>/dev/null && { echo "$candidate"; return; }
  done
  return 1
}

start_wire() {
  node="$(find_node)" || fail "Node.js 24 wasn't found. Set WIRE up again."
  mkdir -p "$tools"
  cd "$installation"
  WORKIQ_EVIDENCE_DATA_DIR="$store" setsid -f "$node" scripts/launch.mjs --port "$port" >>"$log" 2>&1 </dev/null
}

if [ "$mode" = "start" ]; then
  [ -f "$binding" ] || fail "WIRE isn't set up in WSL."
  port="$(sed -n 's/.*"port":\([0-9]*\).*/\1/p' "$binding")"
  start_wire
  exit 0
fi

[ "$mode" = "setup" ] || fail "Unknown mode."
command -v git >/dev/null || fail "Git isn't installed in WSL. Install it (for example: sudo apt install git), then try again."
mkdir -p "$tools/node" "$base"
say "Checking WSL"
if ! node="$(find_node)"; then
  say "Downloading Node.js"
  case "$(uname -m)" in aarch64) cpu=arm64 ;; *) cpu=x64 ;; esac
  version="$(curl -fsSL https://nodejs.org/dist/index.json | tr '{' '\n' | grep '"lts":"' | grep -o '"version":"v24\.[0-9.]*"' | head -1 | cut -d'"' -f4)"
  [ -n "$version" ] || fail "nodejs.org didn't list a Node.js 24 release."
  file="node-$version-linux-$cpu.tar.xz"
  expected="$(curl -fsSL "https://nodejs.org/dist/$version/SHASUMS256.txt" | awk -v f="$file" '$2 == f { print $1 }')"
  [ -n "$expected" ] || fail "nodejs.org didn't publish a checksum for this download."
  curl -fsSL -o "$tools/node/$file" "https://nodejs.org/dist/$version/$file"
  echo "$expected  $tools/node/$file" | sha256sum -c --status || { rm -f "$tools/node/$file"; fail "The Node.js download didn't match its published checksum, so it wasn't used."; }
  tar -xJf "$tools/node/$file" -C "$tools/node" && rm -f "$tools/node/$file"
  node="$(find_node)" || fail "The downloaded Node.js didn't start."
fi
if [ -e "$installation" ]; then
  [ -d "$installation/.git" ] && [ -f "$installation/scripts/launch.mjs" ] || fail "$installation already exists and isn't a WIRE installation. Nothing was changed."
else
  say "Downloading WIRE"
  git clone --quiet "$repository" "$installation"
fi
say "Building WIRE"
npm_cli="$(dirname "$node")/../lib/node_modules/npm/bin/npm-cli.js"
cd "$installation"
PATH="$(dirname "$node"):$PATH" "$node" "$npm_cli" ci --no-audit --no-fund
PATH="$(dirname "$node"):$PATH" "$node" "$npm_cli" run build
mkdir -p "$store"
printf '{"installation":"%s","store":"%s","port":%s}\n' "$installation" "$store" "$port" >"$binding"
say "Starting WIRE"
start_wire
