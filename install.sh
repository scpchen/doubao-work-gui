#!/usr/bin/env bash
set -e
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEST="$HOME/.local/share/doubao-work-gui"
mkdir -p "$DEST" "$HOME/.local/share/applications" "$HOME/.local/bin"
rm -rf "$DEST/public"
cp -r "$SRC/public" "$DEST/"
cp "$SRC/server.mjs" "$SRC/start.sh" "$SRC/README.md" "$DEST/"
chmod +x "$DEST/start.sh"
cat > "$HOME/.local/bin/doubao-gui" <<'SH'
#!/usr/bin/env bash
exec bash "$HOME/.local/share/doubao-work-gui/start.sh" "$@"
SH
chmod +x "$HOME/.local/bin/doubao-gui"
cat > "$HOME/.local/share/applications/doubao-work-gui.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=豆包工作
Name[en]=Doubao Work
Comment=豆包 CLI 图形界面
Exec=bash $DEST/start.sh
Icon=internet-chat
Terminal=false
Categories=Network;Utility;
StartupNotify=true
DESKTOP
if command -v update-desktop-database >/dev/null 2>&1; then update-desktop-database "$HOME/.local/share/applications" >/dev/null 2>&1 || true; fi
echo "安装完成：$DEST"
echo "从应用菜单打开「豆包工作」，或运行：bash $DEST/start.sh"
