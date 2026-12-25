#!/bin/sh
# Register .spicy as a SpicyLab project so double-clicking one opens the app.
# Installs into the current user's XDG dirs; no root needed.
set -e

LAUNCHER="${SPICYLAB_LAUNCHER:-/home/desktop/bin/spicylab.sh}"
ICON_SOURCE="${SPICYLAB_ICON:-$(dirname "$0")/../src-tauri/icons/128x128@2x.png}"

DATA="${XDG_DATA_HOME:-$HOME/.local/share}"
mkdir -p "$DATA/mime/packages" "$DATA/applications" "$DATA/icons/hicolor/256x256/apps"

cp "$(dirname "$0")/spicylab-mime.xml" "$DATA/mime/packages/spicylab.xml"

cat > "$DATA/applications/spicylab.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=SpicyLab
GenericName=Digital audio workstation
Comment=SpicyLab project
Exec=$LAUNCHER %f
Icon=spicylab
Terminal=false
Categories=AudioVideo;Audio;AudioVideoEditing;
MimeType=application/x-spicylab-project;
StartupWMClass=spicylab-app
DESKTOP
chmod +x "$DATA/applications/spicylab.desktop"

if [ -f "$ICON_SOURCE" ]; then
  cp "$ICON_SOURCE" "$DATA/icons/hicolor/256x256/apps/spicylab.png"
  gtk-update-icon-cache -f -t "$DATA/icons/hicolor" >/dev/null 2>&1 || true
fi

update-mime-database "$DATA/mime" >/dev/null 2>&1 || true
update-desktop-database "$DATA/applications" >/dev/null 2>&1 || true
xdg-mime default spicylab.desktop application/x-spicylab-project
echo "spicy -> $(xdg-mime query default application/x-spicylab-project)"
