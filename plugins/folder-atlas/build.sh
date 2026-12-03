#!/bin/bash
# 卷宗 Folder Atlas · 一键构建
# 依赖：macOS 14+ / Command Line Tools（不需要完整 Xcode）
set -euo pipefail
cd "$(dirname "$0")"

APP_NAME="卷宗"
BIN="FolderAtlas"

echo "→ 编译（release）"
if ! swift build -c release 2>/dev/null; then
  swift build -c release --disable-sandbox
fi

echo "→ 组装 .app"
rm -rf dist
mkdir -p "dist/${APP_NAME}.app/Contents/MacOS"
mkdir -p "dist/${APP_NAME}.app/Contents/Resources"
cp ".build/release/${BIN}" "dist/${APP_NAME}.app/Contents/MacOS/${BIN}"

cat > "dist/${APP_NAME}.app/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>卷宗</string>
  <key>CFBundleDisplayName</key><string>卷宗 Folder Atlas</string>
  <key>CFBundleExecutable</key><string>FolderAtlas</string>
  <key>CFBundleIdentifier</key><string>local.folderatlas</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>2.0</string>
  <key>CFBundleVersion</key><string>2</string>
  <key>LSMinimumSystemVersion</key><string>14.0</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>LSApplicationCategoryType</key><string>public.app-category.developer-tools</string>
</dict>
</plist>
PLIST

# 本地 ad-hoc 签名，避免首次打开被直接拦下（未做公证）
codesign --force --sign - "dist/${APP_NAME}.app" >/dev/null 2>&1 || true

SIZE=$(du -sh "dist/${APP_NAME}.app" | cut -f1)
BINSIZE=$(du -h "dist/${APP_NAME}.app/Contents/MacOS/${BIN}" | cut -f1)
echo "✓ dist/${APP_NAME}.app  （${SIZE}，可执行文件 ${BINSIZE}）"
echo "  打开：open \"dist/${APP_NAME}.app\""
echo "  直接扫一个目录：\"dist/${APP_NAME}.app/Contents/MacOS/${BIN}\" --path ~/YourProject"
