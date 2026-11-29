#!/bin/sh
# 编出 bin/reader。改完源码跑一次，产物直接进包。
# 不加 -O 也好使；加是因为插件本来就是常驻进程，启动那点时间不重要。
set -e
cd "$(dirname "$0")" || exit 1
mkdir -p bin
swiftc -O Sources/HTTP.swift Sources/Store.swift Sources/Page.swift Sources/main.swift -o bin/reader
echo "→ bin/reader"
