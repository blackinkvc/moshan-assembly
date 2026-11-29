#!/bin/sh
# 插件入口。中台和装配台都直接执行这个文件（find_launcher / LAUNCHERS 认的名字），
# 这里只做一件事：把基座摆好的环境变量转给 bin/ 里真正的程序。
#
# 端口读 MOSHAN_PORT（基座给），没有就退回 8776；数据目录同理（MOSHAN_DATA_DIR →
# LLMCOST_DIR → 清单里的 data_default）。三条都在程序里判，壳脚本不写死路径。
cd "$(dirname "$0")" || exit 1
exec ./bin/llmcost
