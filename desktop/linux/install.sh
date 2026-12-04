#!/usr/bin/env bash
# Installs ReelStore Player for the current user (no administrator rights): the program, its icons and its launcher entry.
#   ./install.sh                installs into ~/.local
#   ./install.sh --prefix DIR   installs into DIR (for example /usr/local, run with sudo)
#   ./install.sh --uninstall    removes it again (your settings and downloaded content stay)
set -euo pipefail

APP_ID="net.reelstore.player"
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
prefix="$HOME/.local"
uninstall=0
while [ $# -gt 0 ]; do
  case "$1" in
    --prefix) prefix="${2:?--prefix needs a folder}"; shift 2 ;;
    --uninstall) uninstall=1; shift ;;
    -h|--help) sed -n '2,6p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
done

bin="$prefix/bin/reelstore-player"
apps="$prefix/share/applications"
icons="$prefix/share/icons/hicolor"

refresh() {
  command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$apps" >/dev/null 2>&1 || true
  command -v gtk-update-icon-cache >/dev/null 2>&1 && gtk-update-icon-cache -q -t -f "$icons" >/dev/null 2>&1 || true
}

if [ "$uninstall" = 1 ]; then
  rm -f "$bin" "$apps/$APP_ID.desktop"
  find "$icons" -name "$APP_ID.*" -delete 2>/dev/null || true
  refresh
  echo "ReelStore Player removed from $prefix."
  exit 0
fi

[ -f "$here/reelstore-player" ] || { echo "reelstore-player is not next to this script" >&2; exit 1; }
mkdir -p "$prefix/bin" "$apps" "$icons"
install -m 0755 "$here/reelstore-player" "$bin"
# The launcher entry points at the installed program by its full path (a launcher's PATH may not include ~/.local/bin).
sed "s|^Exec=.*|Exec=$bin|" "$here/$APP_ID.desktop" > "$apps/$APP_ID.desktop"
chmod 0644 "$apps/$APP_ID.desktop"
cp -r "$here/icons/hicolor/." "$icons/"
refresh

echo "Installed in $prefix."
echo "  Program : $bin"
echo "  Menu    : ReelStore (look for it in the applications menu)"
if ! ldconfig -p 2>/dev/null | grep -q 'libmpv\.so'; then
  echo
  echo "libmpv is missing: the player needs it to play video."
  echo "  Debian/Ubuntu: sudo apt install libmpv2     Fedora: sudo dnf install mpv-libs     Arch: sudo pacman -S mpv"
fi
