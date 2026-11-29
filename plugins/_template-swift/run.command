#!/bin/sh
# 插件入口。中台和装配台都是直接执行这个文件（find_launcher / LAUNCHERS 认的名字），
# 所以这里只做一件事：把基座摆好的环境变量转给 bin/ 里真正的程序。
cd "$(dirname "$0")" || exit 1
exec ./bin/moshanplug
