# Kindle 看板

把中台看板的卡片拖成模板，Kindle 当副屏轮换显示。

## 它是怎么工作的

```
中台（Rust，8325 内网口）             本插件（Node，8786）
   /api/dash  ──────────────────────▶  取一次全量数据（缓存 20 秒）
   /api/overview ───────────────────▶  CPU / 内存 / 磁盘 / token（缓存 3 分钟）
                                              │
                                   服务端渲染纯 HTML（table 布局、无 JS）
                                              ▼
                                        Kindle 体验版浏览器
```

**为什么服务端渲染**：Kindle 那只 2015 年的老 WebKit 不支持 flexbox、CSS 变量、
箭头函数，也没有 emoji 字体——任何现代页面上去都是白屏。所以复杂度和字体全在
Node 这边处理，Kindle 只收一段「大字号、黑白、无动画」的静态 HTML，靠
`meta refresh` 自己重取。

**不依赖 Python**：入口是 `run.command`（bash），真正干活的是 `server.js`，
零第三方依赖，只用 Node 内置的 `http` / `fs`。

## 两个页面

| 地址 | 给谁看 |
| --- | --- |
| `http://127.0.0.1:8786/edit` | 模板编辑器（中台里点开就是这个） |
| `http://<本机IP>:8786/` | Kindle 打开这个；多个模板按「每 N 分钟」自动轮换 |
| `http://<本机IP>:8786/?t=<模板id>` | 钉死某一个模板，不轮换 |
| `https://<随机名>.trycloudflare.com` | 同上，走公网 HTTPS（见下节，新固件必需） |

中台反代路径 `http://<本机IP>:8322/px/kindle/` 同样可用（反代会往页面里注一段
改路径的脚本，虽然语法是 ES5、老浏览器跑得动，但会把 `meta charset` 推到后面，
中文有乱码风险 —— **Kindle 上优先直连 8786**）。

## 为什么还要一条 HTTPS 隧道

Kindle 固件 5.16.4 之后换了 Chromium 内核的浏览器。这个浏览器**拒绝直接访问内网 IP**：
输 `http://192.168.x.x` 或 `http://192.168.0.1`（路由器）都会报
`could not load the requested resource`，而且**不会发出任何请求**，服务端日志里一条都没有。
MobileRead 上有人踩过同一个坑，最后的解法是给服务器加一个域名（hostname）而不是用 IP。

插件因此自带一份 `cloudflared`（首次启动自动下载到 `bin/`），起一条临时隧道，
把看板挂到一个 `https://xxx.trycloudflare.com` 域名上。域名 + 受信证书，Kindle 就放行了。
隧道地址每次重启会变，写在 `09-个人工作台/Kindle看板/tunnel.txt`，
编辑器画布下方也会直接显示，点一下复制。

不想用隧道就设 `MOSHAN_KINDLE_NO_TUNNEL=1`，或者删掉 `bin/cloudflared`。

备选（不依赖隧道、也不依赖公网）：把 IP 写成域名形式，例如
`http://192.168.0.100.nip.io:8786` 或 `http://192-168-0-100.sslip.io:8786`，
这两个域名由公网 DNS 解析到内网地址。前提是路由器的 DNS 重绑定保护没有拦下来。

## 编辑器

- 左边卡片库，拖（或双击）到中间
- 中间是模板画布，可拖动排序、对列表类卡片设「最多几行」、× 移出
- 右上「每 N 分钟换一屏」= 轮换间隔，0 = 不轮换
- 右边是 Kindle 实际效果（按 620 宽排版再缩放）
- 改完自动保存（也会提示「已保存」），存档在
  `~/Documents/Moshan/09-个人工作台/Kindle看板/templates.json`

## 卡片

`clock` 大时钟 · `date` 日期星期 · `todo` 今日待办 · `event` 今日行程 ·
`work` 中台在做 · `machine` 这台机器 · `svc` 服务在线 · `ledger` 记账 ·
`cost` 花费与用量 · `read` 阅读进度 · `memo` 备忘速记

带 `rows` 的（todo / event / work / memo）可以在画布里调最多显示几行。

## Kindle 那边要做的两件小事

1. 主页搜索框输 `~ds` 回车 —— 关掉十分钟自动休眠（重启后要重输）
2. 插着电 —— 常亮 + 常连 Wi-Fi 很耗电

## 出问题看哪里

| 症状 | 原因 |
| --- | --- |
| 中台里点开是空白/502 | 插件没起来：`~/Library/Logs/cuntu-kindle.log` |
| 日志里 `dyld: Library not loaded` | node 坏了（brew 的 node 曾挂着 icu4c 73 的坏链）；`run.command` 会挨个试，试不到就报「没找到能跑的 node」 |
| Kindle 打开一片白 | 没连同一个 Wi-Fi；或 macOS 防火墙拦了 node 的入站连接 |
| 中文方块 | 走的是 `/px/` 反代且编码被打乱 —— 换 8786 直连 |
| 屏幕十分钟就黑 | `~ds` 没输，或重启过 |

## 全屏刷新（清残影）

墨水屏的物理特性：局部更新会留下上一屏的灰影。看板每次刷新时，先铺一层纯黑、再铺一层纯白，
各停 150ms，然后才让内容露出 —— 等于逼控制器把整屏像素翻转一遍，灰影被彻底抹掉。
代价是每次刷新多约 0.3 秒的黑白闪，可以在编辑器顶栏「全屏刷新（清残影）」关掉；
关掉后刷新更快，但残影会一点点累积。

实现是页面末尾一段 ES5 内联脚本（`server.js` 里的 `einkFlash()`），不依赖任何库、
不用 `const`/箭头函数（Kindle 的 WebKit 不认）。编辑器右侧的小预览不会闪，方便看排版。

## 致谢与借鉴

全屏刷新的**思路**来自 [KindleNoodle](https://github.com/ZH-Labs/KindleNoodle)（作者 ZH-Labs，
其中的 `forceEinkRefresh()`）：用全屏黑 / 白覆盖层触发一次完整的 e-ink 刷新。

该仓库**没有附任何 LICENSE 文件**，按著作权法默认「保留所有权利」。因此本项目**没有复制它的
任何代码**，只借鉴了上述方法，由本项目独立实现（`server.js` 的 `einkFlash()`，含时长钳制、
高度兜底、异常吞掉等自己的处理）。技术方法本身不受著作权保护，受保护的是具体表达。

如要再分发这段代码，请保留 `einkFlash()` 上方的署名注释与本段说明；若 KindleNoodle 之后
补上了许可证，以它的条款为准。
