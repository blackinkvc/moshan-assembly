// glue/all.js —— 把所有胶水加载进来（副作用就是注册）。
//
// studio-run 只 import 这一个文件。加新模块时：
//   1. 写 glue/<模块>.js，里面 registerGlue("moshan.<entry>.<mod>", fn)
//   2. 在这里加一行 import
// 没有第三步 —— 不许在 studio-run 里加 if。

import "./qbittorrent.js";

export { glueOf, glueMeta, glueIds, glueStats, registerGlue } from "./index.js";
