#!/usr/bin/env bash
# ReelStore server installer. Run it as root and nothing else is needed:
#
#   curl -fsSL https://raw.githubusercontent.com/HCDestroyer/reelstore/main/server/install.sh | sudo bash
#   sudo bash install.sh [port]            # from a checkout: installs that copy
#   sudo bash install.sh --uninstall [--purge]
#
# It installs Node.js 22 if there is no Node >= 20, puts the server and its admin panel in /opt/reelstore, keeps
# media and data in /var/lib/reelstore, generates the tokens and the admin password on the first run, and starts
# a systemd service. Running it again upgrades the code and keeps your data, tokens and password.
#
# Environment: REELSTORE_REF (branch or tag to download, default main), REELSTORE_REPO (owner/name),
#              PORT (default 8080), REELSTORE_TRUST_PROXY=1 (behind one reverse proxy),
#              REELSTORE_INSTALL_FFMPEG=1 (also install ffmpeg, for RTMP/SRT/RTSP live sources),
#              REELSTORE_NO_SYSTEMD=1 (install only; for containers), REELSTORE_QUIET=1 (no summary).
#
# It also installs the `reelstore` command (status, logs, upgrade, rollback, backup, restore, config, doctor...).
set -euo pipefail

NAME=reelstore
REPO="${REELSTORE_REPO:-HCDestroyer/reelstore}"
REF="${REELSTORE_REF:-main}"
APP_DIR=/opt/$NAME
DATA_DIR=/var/lib/$NAME
ENV_DIR=/etc/$NAME
ENV_FILE=$ENV_DIR/$NAME.env
UNIT=/etc/systemd/system/$NAME.service
CONF=$ENV_DIR/install.conf
BACKUP_DIR=/var/backups/$NAME
QUIET="${REELSTORE_QUIET:-}"
# An upgrade without an explicit ref keeps following the one this server was installed from.
if [ -z "${REELSTORE_REF:-}" ] && [ -f "$CONF" ]; then
  SAVED_REF="$(sed -n 's/^REF=//p' "$CONF" | tail -1)"
  REF="${SAVED_REF:-$REF}"
fi
if [ -z "${REELSTORE_REPO:-}" ] && [ -f "$CONF" ]; then
  SAVED_REPO="$(sed -n 's/^REPO=//p' "$CONF" | tail -1)"
  REPO="${SAVED_REPO:-$REPO}"
fi
# A port given as PORT=... or as an argument is applied even when upgrading; otherwise the saved one is kept.
PORT_GIVEN="${PORT:+1}"
PORT="${PORT:-8080}"

say() { printf '\033[1m==>\033[0m %s\n' "$*"; }
die() { printf '\033[31merror:\033[0m %s\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "run as root (put sudo before bash)"

# ---- arguments
UNINSTALL=0 PURGE=0
for arg in "$@"; do
  case "$arg" in
    --uninstall) UNINSTALL=1 ;;
    --purge) PURGE=1 ;;
    [0-9]*) PORT="$arg"; PORT_GIVEN=1 ;;
    -h|--help) sed -n '2,14p' "$0"; exit 0 ;;
    *) die "unknown argument: $arg" ;;
  esac
done

use_systemd() { [ -z "${REELSTORE_NO_SYSTEMD:-}" ] && command -v systemctl >/dev/null 2>&1 && [ -d /run/systemd/system ]; }

if [ "$UNINSTALL" -eq 1 ]; then
  if use_systemd; then
    systemctl disable --now "$NAME" 2>/dev/null || true
    rm -f "$UNIT"
    systemctl daemon-reload
  fi
  rm -rf "$APP_DIR" "$APP_DIR.prev"
  rm -f /usr/local/bin/reelstore-admin /usr/local/bin/reelstore
  if [ "$PURGE" -eq 1 ]; then
    rm -rf "$DATA_DIR" "$ENV_DIR"
    id "$NAME" >/dev/null 2>&1 && userdel "$NAME" || true
    say "Uninstalled; media, data and tokens deleted."
  else
    say "Uninstalled. Media, data and tokens were kept in $DATA_DIR and $ENV_DIR (add --purge to delete them)."
  fi
  exit 0
fi

# ---- Node.js >= 20
node_ok() { command -v node >/dev/null 2>&1 && [ "$(node -p 'process.versions.node.split(".")[0]')" -ge 20 ]; }

install_node() {
  say "Installing Node.js 22 (none >= 20 found)"
  if command -v apt-get >/dev/null 2>&1; then
    export DEBIAN_FRONTEND=noninteractive
    apt-get update -qq && apt-get install -y -qq curl ca-certificates gnupg >/dev/null
    curl -fsSL https://deb.nodesource.com/setup_22.x | bash - >/dev/null
    apt-get install -y -qq nodejs >/dev/null
  elif command -v dnf >/dev/null 2>&1; then
    dnf install -y -q curl ca-certificates >/dev/null
    curl -fsSL https://rpm.nodesource.com/setup_22.x | bash - >/dev/null
    dnf install -y -q nodejs >/dev/null
  elif command -v yum >/dev/null 2>&1; then
    curl -fsSL https://rpm.nodesource.com/setup_22.x | bash - >/dev/null
    yum install -y -q nodejs >/dev/null
  elif command -v apk >/dev/null 2>&1; then
    apk add --no-cache nodejs npm >/dev/null
  else
    die "cannot install Node.js on this system; install Node >= 20 and run this again"
  fi
  node_ok || die "Node.js >= 20 is still missing after installing it"
}

node_ok || install_node
command -v npm >/dev/null 2>&1 || die "npm is missing; install it with your package manager"
say "Using Node $(node -v)"

# ---- source: the checkout this script sits in, or a download
COMMIT=""
REF_LABEL="$REF"
WORK=""
cleanup() { [ -n "$WORK" ] && rm -rf "$WORK"; return 0; }
trap cleanup EXIT

SRC=""
if [ -n "${BASH_SOURCE[0]:-}" ] && [ -f "$(dirname "${BASH_SOURCE[0]}")/src/index.js" ]; then
  SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
  say "Installing from $SRC"
  COMMIT="$(git -C "$SRC" rev-parse HEAD 2>/dev/null || true)"
  REF_LABEL="local"
else
  command -v curl >/dev/null 2>&1 || die "curl is required"
  WORK="$(mktemp -d)"
  say "Downloading $REPO@$REF"
  curl -fsSL "https://codeload.github.com/$REPO/tar.gz/$REF" | tar -xz -C "$WORK" --strip-components=1 \
    || die "download failed (is $REPO@$REF reachable and public?)"
  SRC="$WORK/server"
  [ -f "$SRC/src/index.js" ] || die "the download has no server/ folder"
  # Which commit this is, for `reelstore check-update` (best effort: the tarball itself does not say).
  COMMIT="$(curl -fsS -m 8 -H 'Accept: application/vnd.github.sha' "https://api.github.com/repos/$REPO/commits/$REF" 2>/dev/null || true)"
  REF_LABEL="$REF"
fi

# ---- install the code (data and tokens live elsewhere, so upgrades never touch them)
if ! id "$NAME" >/dev/null 2>&1; then
  useradd --system --home-dir "$DATA_DIR" --shell /usr/sbin/nologin "$NAME" 2>/dev/null \
    || adduser -S -h "$DATA_DIR" -s /sbin/nologin "$NAME"
fi
mkdir -p "$APP_DIR" "$DATA_DIR" "$ENV_DIR"
[ -f "$SRC/public/admin/index.html" ] || die "this copy has no admin panel (server/public/admin); use a release or the main branch"
rm -rf "$APP_DIR/src" "$APP_DIR/public"
cp -r "$SRC/src" "$SRC/public" "$SRC/package.json" "$APP_DIR/"
[ -f "$SRC/package-lock.json" ] && cp "$SRC/package-lock.json" "$APP_DIR/"
say "Installing dependencies"
(cd "$APP_DIR" && npm install --omit=dev --no-audit --no-fund --loglevel=error)
[ -f "$SRC/bin/reelstore" ] || die "this copy has no bin/reelstore"
cp "$SRC/install.sh" "$APP_DIR/install.sh"
rm -rf "$APP_DIR/bin" && mkdir -p "$APP_DIR/bin" && cp "$SRC/bin/reelstore" "$APP_DIR/bin/reelstore"
# Written to a new file and then moved over the old one: during `reelstore upgrade` the running script is replaced, and
# overwriting it in place would corrupt the execution.
install -m 755 "$SRC/bin/reelstore" /usr/local/bin/reelstore.new && mv -f /usr/local/bin/reelstore.new /usr/local/bin/reelstore
# Kept for older notes and scripts: reelstore-admin users|passwd == reelstore users|passwd.
printf '#!/bin/sh\nexec /usr/local/bin/reelstore "$@"\n' >/usr/local/bin/reelstore-admin.new
chmod 755 /usr/local/bin/reelstore-admin.new && mv -f /usr/local/bin/reelstore-admin.new /usr/local/bin/reelstore-admin
[[ "$COMMIT" =~ ^[0-9a-f]{40}$ ]] || COMMIT=""
PKG_VERSION="$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$APP_DIR/package.json" | head -1)"
cat >"$APP_DIR/VERSION" <<VERSION
{
  "ref": "$REF_LABEL",
  "commit": "$COMMIT",
  "installedAt": "$(date -u +%Y-%m-%dT%H:%M:%SZ)",
  "app": "$PKG_VERSION"
}
VERSION
cat >"$CONF" <<CONFIG
# Written by install.sh; read by the reelstore command.
REPO=$REPO
REF=$REF
APP_DIR=$APP_DIR
DATA_DIR=$DATA_DIR
ENV_FILE=$ENV_FILE
BACKUP_DIR=$BACKUP_DIR
NODE_BIN=$(command -v node)
CONFIG
chown -R root:root "$APP_DIR"
chown -R "$NAME":"$NAME" "$DATA_DIR"

# ---- ffmpeg: only needed for live streams from RTMP, SRT, RTSP or UDP sources (HLS streams work without it)
if ! command -v ffmpeg >/dev/null 2>&1 && [ -n "${REELSTORE_INSTALL_FFMPEG:-}" ]; then
  say "Installing ffmpeg (REELSTORE_INSTALL_FFMPEG is set)"
  if command -v apt-get >/dev/null 2>&1; then
    DEBIAN_FRONTEND=noninteractive apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq ffmpeg >/dev/null || true
  elif command -v dnf >/dev/null 2>&1; then
    dnf install -y -q ffmpeg >/dev/null 2>&1 || dnf install -y -q ffmpeg-free >/dev/null 2>&1 || true
  elif command -v yum >/dev/null 2>&1; then
    yum install -y -q ffmpeg >/dev/null 2>&1 || true
  elif command -v apk >/dev/null 2>&1; then
    apk add --no-cache ffmpeg >/dev/null 2>&1 || true
  fi
  command -v ffmpeg >/dev/null 2>&1 || echo "  warning: ffmpeg could not be installed; install it by hand for RTMP/SRT/RTSP streams"
fi

# ---- configuration: tokens are made once and kept
FIRST_RUN=0
token() { head -c 24 /dev/urandom | base64 | tr -d '=+/\n' | cut -c1-24; }
if [ ! -f "$ENV_FILE" ]; then
  FIRST_RUN=1
  umask 077
  cat >"$ENV_FILE" <<EOF
PORT=$PORT
DATA_DIR=$DATA_DIR
REELSTORE_TOKEN=$(token)
REELSTORE_ADMIN_TOKEN=$(token)
REELSTORE_ADMIN_USER=admin
REELSTORE_ADMIN_PASSWORD=$(token)
EOF
  umask 022
fi
# An install made before the panel existed has no login yet: add one without touching the rest. Once users exist in the
# database the initial password is not needed (and may have been removed on purpose), so nothing is invented then.
if ! grep -q '^REELSTORE_ADMIN_PASSWORD=' "$ENV_FILE" && ! grep -q '"passHash"' "$DATA_DIR/db.json" 2>/dev/null; then
  FIRST_RUN=1
  {
    echo "REELSTORE_ADMIN_USER=admin"
    echo "REELSTORE_ADMIN_PASSWORD=$(token)"
  } >>"$ENV_FILE"
fi
# Behind a reverse proxy (Nginx Proxy Manager...): REELSTORE_TRUST_PROXY=1 makes the server read the client address
# from X-Forwarded-For. Only set it when ONE trusted proxy is in front, never when clients can reach the port directly.
if [ -n "${REELSTORE_TRUST_PROXY:-}" ]; then
  if grep -q '^REELSTORE_TRUST_PROXY=' "$ENV_FILE"; then
    sed -i "s/^REELSTORE_TRUST_PROXY=.*/REELSTORE_TRUST_PROXY=$REELSTORE_TRUST_PROXY/" "$ENV_FILE"
  else
    echo "REELSTORE_TRUST_PROXY=$REELSTORE_TRUST_PROXY" >>"$ENV_FILE"
  fi
fi
chmod 640 "$ENV_FILE"
chgrp "$NAME" "$ENV_FILE"
if [ -n "$PORT_GIVEN" ]; then
  if grep -q '^PORT=' "$ENV_FILE"; then sed -i "s/^PORT=.*/PORT=$PORT/" "$ENV_FILE"; else echo "PORT=$PORT" >>"$ENV_FILE"; fi
fi
# shellcheck disable=SC1090
PORT="$(. "$ENV_FILE"; echo "$PORT")"

# ---- service
if use_systemd; then
  cat >"$UNIT" <<EOF
[Unit]
Description=ReelStore content server
After=network-online.target
Wants=network-online.target

[Service]
User=$NAME
Group=$NAME
WorkingDirectory=$APP_DIR
EnvironmentFile=$ENV_FILE
ExecStart=$(command -v node) $APP_DIR/src/index.js
Restart=always
RestartSec=3
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
ReadWritePaths=$DATA_DIR

[Install]
WantedBy=multi-user.target
EOF
  systemctl daemon-reload
  systemctl enable "$NAME" >/dev/null 2>&1
  systemctl restart "$NAME"
  sleep 1
  systemctl is-active --quiet "$NAME" || { journalctl -u "$NAME" -n 20 --no-pager >&2; die "the service did not start"; }
  say "Service started (systemctl status $NAME, journalctl -u $NAME -f)"
else
  say "No systemd here: the service was not created. Start it with:"
  echo "  sudo -u $NAME env \$(cat $ENV_FILE | xargs) node $APP_DIR/src/index.js"
fi

# ---- summary
if [ -n "$QUIET" ]; then
  say "Installed ($REF_LABEL)"
  exit 0
fi
ADDR="$(hostname -I 2>/dev/null | awk '{print $1}')"
ADDR="${ADDR:-<this-server>}"
# shellcheck disable=SC1090
. "$ENV_FILE"
echo
echo "  ReelStore server is ready."
echo
echo "  Admin panel  : http://$ADDR:$PORT/admin/"
echo "  User         : ${REELSTORE_ADMIN_USER:-admin}"
if [ "$FIRST_RUN" -eq 1 ]; then
  echo "  Password     : $REELSTORE_ADMIN_PASSWORD   (initial: change it in the panel, \"Mi cuenta\")"
else
  echo "  Password     : the one you set in the panel. Forgotten? sudo reelstore passwd ${REELSTORE_ADMIN_USER:-admin}"
fi
echo
echo "  For the player app (Settings):"
echo "  Server       : http://$ADDR:$PORT"
echo "  Player token : $REELSTORE_TOKEN"
echo
echo "  Scripts can use the admin token instead of the login: $REELSTORE_ADMIN_TOKEN"
echo "  Tokens and settings are kept in $ENV_FILE; run this installer again to upgrade."
echo "  Users and passwords live in the panel (and in $DATA_DIR); list or reset them with: sudo reelstore users"
echo "  Manage the server with the reelstore command: sudo reelstore status | logs | upgrade | backup | doctor"
if ! command -v ffmpeg >/dev/null 2>&1; then
  echo "  Live streams: RTMP, SRT, RTSP and UDP sources need ffmpeg (HLS works without it): sudo reelstore install-ffmpeg"
fi
# A running service does not mean it is reachable: a host firewall often blocks the new port.
if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -q "Status: active"; then
  echo "  Firewall (ufw) is active: open the port with   sudo ufw allow $PORT/tcp"
elif command -v firewall-cmd >/dev/null 2>&1 && firewall-cmd --state >/dev/null 2>&1; then
  echo "  Firewall (firewalld) is active: open the port with   sudo firewall-cmd --permanent --add-port=$PORT/tcp && sudo firewall-cmd --reload"
fi
