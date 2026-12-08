/* 由 tools/pluginctl.py index 生成，别手改 */
window.MOSHAN_STORE = {
 "schema": "moshan.store/1",
 "name": "墨山插件仓库",
 "note": "由 tools/pluginctl.py index 生成，别手改",
 "updated_at": "2026-12-08T21:37:42+08:00",
 "repo": "/Users/pamphile/WorkBuddy/spaces/2026_11_24_16-30-17",
 "repo_url": "https://github.com/blackinkvc/moshan-assembly",
 "categories": [
  {
   "id": "workbench",
   "name": "工作台"
  },
  {
   "id": "collect",
   "name": "收集"
  },
  {
   "id": "read",
   "name": "阅读"
  },
  {
   "id": "media",
   "name": "影音"
  },
  {
   "id": "create",
   "name": "创作"
  },
  {
   "id": "dev",
   "name": "开发"
  },
  {
   "id": "life",
   "name": "生活"
  },
  {
   "id": "sys",
   "name": "系统"
  },
  {
   "id": "refined",
   "name": "炼化"
  }
 ],
 "plugins": [
  {
   "id": "kindle",
   "name": "Kindle 看板",
   "version": "0.1.0",
   "summary": "把中台卡片拖成模板，Kindle 当副屏轮换显示",
   "category": "workbench",
   "category_name": "工作台",
   "kind": "service",
   "port": 8786,
   "dev_port": null,
   "installed": true,
   "data_default": "~/Documents/Moshan/09-个人工作台/Kindle看板",
   "tags": [
    "Kindle",
    "副屏",
    "看板",
    "墨水屏"
   ],
   "shots": [],
   "pack": "plugins/_packs/kindle-0.1.0.moshanplug",
   "path": "plugins/workbench/kindle",
   "sha256": "4611ca002055f82177de4706016528676bf7d5cef4fdc68c7109cd4c7b3220cc",
   "size": 430322,
   "source": "https://github.com/blackinkvc/moshan-assembly/tree/main/plugins/workbench/kindle",
   "updated_at": "2026-12-08T21:37:42+08:00"
  },
  {
   "id": "llmcost",
   "name": "Token 价格追踪",
   "version": "2.0.0",
   "summary": "大模型 API / 套餐 / 本地部署 三维度成本追踪，含多源交叉核验",
   "category": "workbench",
   "category_name": "工作台",
   "kind": "service",
   "port": 8776,
   "dev_port": null,
   "installed": true,
   "data_default": "~/Documents/AI项目/13-算价",
   "tags": [
    "算价",
    "token",
    "成本",
    "swift"
   ],
   "shots": [],
   "pack": "plugins/_packs/llmcost-2.0.0.moshanplug",
   "path": "plugins/workbench/llmcost",
   "sha256": "62c318146bedf3dcdf91b86c5b4a1c11871ff9ea520ee2fdb56a57e0dfc34124",
   "size": 151249,
   "source": "https://github.com/blackinkvc/moshan-assembly/tree/main/plugins/workbench/llmcost",
   "updated_at": "2026-12-08T21:37:42+08:00"
  },
  {
   "id": "equity",
   "name": "股权项目台",
   "version": "0.2.0",
   "summary": "资料丢进来按表头填好，登记表一键出 Word",
   "category": "workbench",
   "category_name": "工作台",
   "kind": "service",
   "port": 8796,
   "dev_port": 8896,
   "installed": true,
   "data_default": "~/Documents/AI项目/20-股权项目",
   "tags": [
    "股权",
    "投资",
    "尽调",
    "docx",
    "档案"
   ],
   "shots": [],
   "pack": "plugins/_packs/equity-0.2.0.moshanplug",
   "path": "plugins/workbench/equity",
   "sha256": "cf72de82e4de7358a579114e24c2d982586a268e06a7b4d0cbde141313108314",
   "size": 60341,
   "source": "https://github.com/blackinkvc/moshan-assembly/tree/main/plugins/workbench/equity",
   "updated_at": "2026-12-08T21:37:42+08:00"
  },
  {
   "id": "refine",
   "name": "顷刻炼化",
   "version": "0.4.0",
   "summary": "搜仓库名或粘贴 GitHub 链接，拆解并炼化成中台模块",
   "category": "workbench",
   "category_name": "工作台",
   "kind": "service",
   "port": 8790,
   "dev_port": null,
   "installed": true,
   "data_default": "~/Documents/Moshan/09-个人工作台/顷刻炼化",
   "tags": [
    "炼化",
    "GitHub",
    "胶水"
   ],
   "shots": [],
   "pack": "plugins/_packs/refine-0.4.0.moshanplug",
   "path": "plugins/workbench/refine",
   "sha256": "91476322b8aa158f00703b7b18b2acf48469bec27cba23dc1a1d5c4f4ef8c7f4",
   "size": 5595,
   "source": "https://github.com/blackinkvc/moshan-assembly/tree/main/plugins/workbench/refine",
   "updated_at": "2026-12-08T21:37:42+08:00"
  },
  {
   "id": "reader",
   "name": "阅读",
   "version": "0.2.0",
   "summary": "读 08-阅读 里的长文：主题 / 正文 / 划线笔记 / 书签进度",
   "category": "read",
   "category_name": "阅读",
   "kind": "service",
   "port": 8775,
   "dev_port": 8885,
   "installed": true,
   "data_default": "~/Documents/Moshan/08-阅读",
   "tags": [],
   "shots": [],
   "pack": "plugins/_packs/reader-0.2.0.moshanplug",
   "path": "plugins/read/reader",
   "sha256": "1e27bbcca33a7bad154fddd9acc35e61a28a8b2082c2d8734a98cc05347c66d3",
   "size": 120816,
   "source": "https://github.com/blackinkvc/moshan-assembly/tree/main/plugins/read/reader",
   "updated_at": "2026-12-08T21:37:42+08:00"
  }
 ]
};
