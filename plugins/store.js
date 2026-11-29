/* 由 tools/pluginctl.py index 生成，别手改 */
window.MOSHAN_STORE = {
 "schema": "moshan.store/1",
 "name": "墨山插件仓库",
 "note": "由 tools/pluginctl.py index 生成，别手改",
 "updated_at": "2026-11-29T18:07:51+08:00",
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
  }
 ],
 "plugins": [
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
   "updated_at": "2026-11-29T18:07:51+08:00"
  },
  {
   "id": "refine",
   "name": "顷刻炼化",
   "version": "0.3.0",
   "summary": "输入 GitHub 链接，拆解并炼化成中台模块",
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
   "pack": "plugins/_packs/refine-0.3.0.moshanplug",
   "path": "plugins/workbench/refine",
   "sha256": "30338a4f5e695f3a467877ade8c7a3107e1d083a5fc223591e08b84485a10f1a",
   "size": 5567,
   "source": "https://github.com/blackinkvc/moshan-assembly/tree/main/plugins/workbench/refine",
   "updated_at": "2026-11-29T18:07:51+08:00"
  }
 ]
};
