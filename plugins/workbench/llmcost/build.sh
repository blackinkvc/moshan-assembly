#!/bin/sh
# 编出 bin/llmcost。改完源码跑一次，产物直接进包。
set -e
cd "$(dirname "$0")" || exit 1
mkdir -p bin
swiftc -O Sources/Store.swift Sources/Compute.swift Sources/HTTP.swift Sources/main.swift \
  -o bin/llmcost
echo "→ bin/llmcost"
