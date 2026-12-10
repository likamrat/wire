# WIRE setup and start inside WSL, run by the WIRE Copilot plugin.
# Usage: bash wire-wsl.sh setup <repository> <port|auto> [release] [Windows Node.js folder] | bash wire-wsl.sh start
set -euo pipefail
mode="${1:-}"; repository="${2:-}"; port="${3:-}"; release="${4:-}"; windows_node="${5:-}"
share="${XDG_DATA_HOME:-$HOME/.local/share}"
base="$share/WorkIQEvidence"; installation="$base/installation-main"; store="$base/data"
tools="$share/WIRE"; binding="$tools/copilot-wsl.json"; log="$tools/wire.log"
say() { echo "WIRE-SETUP: $1"; }
fail() { echo "WIRE-SETUP-ERROR: $1" >&2; exit 1; }

node_major() { "$1" --version 2>/dev/null | sed -n 's/^v\([0-9]*\)\..*/\1/p'; }

find_node() {
  # The real file, not a link to it (e.g. ~/.local/bin/node), so npm is found beside it.
  if command -v node >/dev/null && [ "$(node_major "$(command -v node)")" -ge 24 ] 2>/dev/null; then readlink -f "$(command -v node)"; return; fi
  for candidate in "$tools"/node/*/bin/node; do
    [ -x "$candidate" ] && [ "$(node_major "$candidate")" -ge 24 ] 2>/dev/null && { echo "$candidate"; return; }
  done
  return 1
}

start_wire() {
  node="$(find_node)" || fail "Node.js 24 wasn't found. Set WIRE up again."
  mkdir -p "$tools"
  cd "$installation"
  # The Windows Node.js setup added, first on PATH, so WIRE can read the Copilot app history on Windows.
  wn="$(sed -n 's/.*"windowsNode":"\([^"]*\)".*/\1/p' "$binding" 2>/dev/null || true)"
  [ -n "$wn" ] && [ -d "$wn" ] && PATH="$wn:$PATH"
  WORKIQ_EVIDENCE_DATA_DIR="$store" PATH="$PATH" setsid -f "$node" scripts/launch.mjs --port "$port" >>"$log" 2>&1 </dev/null
}

if [ "$mode" = "start" ]; then
  [ -f "$binding" ] || fail "WIRE isn't set up in WSL."
  port="$(sed -n 's/.*"port":\([0-9]*\).*/\1/p' "$binding")"
  start_wire
  exit 0
fi

[ "$mode" = "setup" ] || fail "Unknown mode."
command -v git >/dev/null || fail "Git isn't installed in WSL. Install it (for example: sudo apt install git), then try again."
command -v curl >/dev/null || fail "curl isn't installed in WSL. Install it (for example: sudo apt install curl), then try again."
for site in https://github.com https://nodejs.org https://registry.npmjs.org; do
  curl -fsSI --max-time 10 -o /dev/null "$site" 2>/dev/null || curl -sSI --max-time 10 -o /dev/null "$site" 2>/dev/null \
    || fail "Setup couldn't reach ${site#https://} from WSL, which it downloads WIRE from. Check that WSL is online. If your network uses a proxy, set HTTPS_PROXY in WSL. Then choose Try again."
done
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
if [ -d "$installation/.git" ] && [ ! -f "$installation/package.json" ]; then
  # A clone an older setup started but didn't finish: kept aside, never deleted, and downloaded again.
  mv "$installation" "$installation.interrupted-$(date +%s)"
fi
if [ -e "$installation" ]; then
  [ -d "$installation/.git" ] && [ -f "$installation/scripts/launch.mjs" ] || fail "$installation already exists and isn't a WIRE installation. Nothing was changed."
else
  say "Downloading WIRE"
  # Only this setup writes the staging folder, so what an interrupted download left there is started again.
  rm -rf "$installation.partial"
  git clone --quiet -c core.autocrlf=false "$repository" "$installation.partial"
  if [ -n "$release" ] && commit="$(git -C "$installation.partial" rev-parse --verify --quiet "refs/tags/v$release^{commit}")"; then
    git -C "$installation.partial" reset --hard --quiet "$commit"
  fi
  mv "$installation.partial" "$installation"
fi
# WIRE's prebuilt files for this release, used only when they match SHA256SUMS and name the commit checked out here.
prebuilt() {
  [ -n "$release" ] && [ "$(uname -m)" = x86_64 ] || return 1
  head="$(git -C "$installation" rev-parse HEAD)" || return 1
  tagged="$(git -C "$installation" rev-parse --verify --quiet "refs/tags/v$release^{commit}")" || return 1
  [ "$head" = "$tagged" ] || return 1
  file="wire-v$release-linux-x64.tar.gz"; url="https://github.com/likamrat/wire/releases/download/v$release"
  expected="$(curl -fsSL "$url/SHA256SUMS" 2>/dev/null | awk -v f="$file" '$2 == f { print $1 }')"
  [ -n "$expected" ] || return 1
  curl -fsSL -o "$tools/$file" "$url/$file" 2>/dev/null || { rm -f "$tools/$file"; return 1; }
  echo "$expected  $tools/$file" | sha256sum -c --status || { rm -f "$tools/$file"; return 1; }
  rm -rf "$installation/dist" "$installation/node_modules"
  tar -xzf "$tools/$file" -C "$installation" || { rm -f "$tools/$file"; rm -rf "$installation/dist" "$installation/node_modules"; return 1; }
  rm -f "$tools/$file"
  "$node" -e 'const b = require(process.argv[1]); process.exit(b.commit === process.argv[2] && b.platform === "linux" && b.arch === "x64" ? 0 : 1)' \
    "$installation/dist/wire-bundle.json" "$head" 2>/dev/null || { rm -rf "$installation/dist" "$installation/node_modules"; return 1; }
}
cd "$installation"
if ! prebuilt; then
  say "Building WIRE"
  npm_cli="$(dirname "$node")/../lib/node_modules/npm/bin/npm-cli.js"
  if [ -f "$npm_cli" ]; then npm() { PATH="$(dirname "$node"):$PATH" "$node" "$npm_cli" "$@"; }
  else command -v npm >/dev/null || fail "npm wasn't found with Node.js in WSL. Install npm (for example: sudo apt install npm), then try again."; npm() { PATH="$(dirname "$node"):$PATH" command npm "$@"; }
  fi
  npm ci --no-audit --no-fund
  npm run build
fi
mkdir -p "$store"
if [ "$port" = auto ]; then
  if [ -f scripts/choose-port.mjs ]; then
    port="$("$node" scripts/choose-port.mjs --record "$binding")" || fail "No free port for WIRE."
  else
    port="${WIRE_PORT:-4000}"
  fi
  echo "WIRE-PORT: $port"
fi
wn=""
[ -n "$windows_node" ] && command -v wslpath >/dev/null && wn="$(wslpath -u "$windows_node" 2>/dev/null || true)"
printf '{"installation":"%s","store":"%s","port":%s,"copilot":true,"windowsNode":"%s"}\n' "$installation" "$store" "$port" "$wn" >"$binding"
say "Starting WIRE"
start_wire
