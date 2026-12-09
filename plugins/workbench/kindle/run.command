#!/bin/bash
# Kindle 看板插件入口。中台直接执行这个文件（find_launcher 认 run.command），
# 所以这里只做一件事：把基座摆好的数据目录转给下面的 Node 进程。
cd "$(dirname "$0")" || exit 1

export MOSHAN_KINDLE_DIR="${MOSHAN_KINDLE_DIR:-$HOME/Documents/Moshan/09-个人工作台/Kindle看板}"
export MOSHAN_KINDLE_PORT="${MOSHAN_KINDLE_PORT:-8786}"
# Kindle 要能直接连，所以默认绑所有网卡；只想本机看就设 MOSHAN_KINDLE_BIND=127.0.0.1
export MOSHAN_KINDLE_BIND="${MOSHAN_KINDLE_BIND:-0.0.0.0}"

# 逐个试：本机 brew 的 node 曾经挂着 icu4c 73 的坏链（dyld 直接起不来），
# 所以不能只看「文件在不在」，得真跑一句 -e 1 才认。
NODE=""
for N in "$(command -v node 2>/dev/null)" \
         "$HOME/.workbuddy/binaries/node/versions"/*/bin/node \
         /opt/homebrew/bin/node /usr/local/bin/node; do
  if [ -n "$N" ] && [ -x "$N" ] && "$N" -e "1" >/dev/null 2>&1; then NODE="$N"; break; fi
done
[ -n "$NODE" ] || { echo "没找到能跑的 node（装了 Homebrew 的 node 可能在 /opt/homebrew/bin）"; exit 1; }

# 云端入口（cloudflared 隧道）默认关闭 —— 走公网意味着看板内容经过境外节点，
# 而且 quick tunnel 不做任何鉴权，拿到地址的人都能看。
# 只在家用：Kindle 输 http://<主机名>.local:<端口>，由 Bonjour/mDNS 在局域网内解析，
# 内容一步都不出内网。确实需要外网访问时，把下面这行改成 0（会先下 19MB 的 cloudflared）。
export MOSHAN_KINDLE_NO_TUNNEL="${MOSHAN_KINDLE_NO_TUNNEL:-1}"

if [ "$MOSHAN_KINDLE_NO_TUNNEL" != "1" ] && [ ! -x bin/cloudflared ]; then
  mkdir -p bin
  ( cd bin && curl -fsSL --max-time 120 -o cf.tgz \
      "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-darwin-arm64.tgz" \
    && tar xzf cf.tgz && rm -f cf.tgz && chmod +x cloudflared \
    && xattr -dr com.apple.quarantine cloudflared 2>/dev/null ) || echo "cloudflared 没下下来，跳过云端入口"
fi

exec "$NODE" server.js
