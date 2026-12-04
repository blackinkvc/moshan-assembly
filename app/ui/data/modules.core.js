// modules.core.js —— 手写的「抽象节点」。
//
// 与 modules.gen.js 的分工：
//   · 这里：不绑定任何软件的通用动作（收链接、抓正文、分类、写文件…）。
//     画流程时先用这些，一眼看得出意图，跟装的是 qBittorrent 还是别的无关。
//   · 那边：catalog 里 99 个具体模块，端口由它们声明的能力决定。
// 两边类型词表是同一套，所以抽象节点能直接接到具体模块上 ——
// 这就是「先画意思，再落到软件」的那一步。

/* 类型色用 CSS 变量而不是字面色值：深色主题下端口要跟着亮一档，
   写死的十六进制在深色画布上会糊成一团。变量定义见 styles/studio.css。 */
export const TYPE_COLOR = {
  url: "var(--st-t-url)",
  text: "var(--st-t-text)",
  json: "var(--st-t-json)",
  items: "var(--st-t-items)",
  files: "var(--st-t-files)",
  rows: "var(--st-t-rows)",
  event: "var(--st-t-event)",
  scene: "var(--st-t-scene)",
  label: "var(--st-t-text)",
  any: "var(--st-t-any)",
};

/** 类型的白话解释：接错线时告诉人「这里缺的是什么」，而不是只报类型名 */
export const TYPE_HINT = {
  url: "地址",
  text: "一段文字",
  json: "结构化的一个对象",
  items: "一串条目",
  files: "磁盘上的文件",
  rows: "查询结果的行",
  event: "发生了一件事（不传数据）",
  scene: "一个场景",
  any: "任意",
};

export const CORE_GROUPS = [
  {
    g: "数据源",
    items: [
      {
        t: "收件箱链接",
        ty: "moshan.url.inbox",
        ins: [],
        outs: [["url", "url"]],
        params: [
          { k: "dir", l: "监听目录", t: "text", v: "07-收件箱" },
          { k: "list", l: "直接给链接", t: "text", v: "" },
          { k: "watch", l: "持续监听", t: "bool", v: true },
        ],
      },
      {
        t: "HTTP 抓取",
        ty: "moshan.http.get",
        ins: [["url", "url"]],
        outs: [["json", "json"]],
        params: [
          { k: "method", l: "方法", t: "select", v: "GET", opts: ["GET", "POST"] },
          { k: "timeout", l: "超时（秒）", t: "num", v: 20 },
        ],
      },
      {
        t: "文件夹监听",
        ty: "moshan.file.watch",
        ins: [],
        outs: [["files", "files"]],
        params: [
          { k: "dir", l: "目录", t: "text", v: "04-存图" },
          { k: "ext", l: "后缀", t: "text", v: "png,jpg" },
        ],
      },
      {
        t: "SQLite 查询",
        ty: "moshan.db.query",
        ins: [],
        outs: [["rows", "rows"]],
        params: [
          { k: "db", l: "库文件", t: "text", v: "notes.db" },
          { k: "sql", l: "SQL", t: "text", v: "select * from notes" },
        ],
      },
    ],
  },
  {
    g: "处理",
    items: [
      {
        t: "抓正文",
        ty: "moshan.article.fetch",
        ins: [["url", "url"]],
        outs: [
          ["text", "text"],
          ["items", "items"],
        ],
        params: [
          { k: "keepImg", l: "保留图片", t: "bool", v: true },
          { k: "minChars", l: "最少字数", t: "num", v: 300 },
        ],
      },
      {
        t: "正则提取",
        ty: "moshan.text.regex",
        ins: [["text", "text"]],
        outs: [["text", "text"]],
        params: [
          { k: "pattern", l: "正则", t: "text", v: "(\\d{4}-\\d{2}-\\d{2})" },
          { k: "group", l: "取第几组", t: "num", v: 1 },
        ],
      },
      {
        t: "去重",
        ty: "moshan.text.dedup",
        ins: [["items", "items"]],
        outs: [["items", "items"]],
        params: [{ k: "by", l: "依据", t: "select", v: "url", opts: ["url", "title", "hash"] }],
      },
      {
        t: "格式转换",
        ty: "moshan.text.format",
        ins: [["text", "text"]],
        outs: [["text", "text"]],
        params: [{ k: "to", l: "转成", t: "select", v: "markdown", opts: ["markdown", "html", "plain"] }],
      },
      {
        t: "条件分支",
        ty: "moshan.flow.if",
        ins: [["any", "any"]],
        outs: [
          ["yes", "any"],
          ["no", "any"],
        ],
        params: [
          { k: "field", l: "看哪个字段", t: "text", v: "len" },
          { k: "op", l: "判断", t: "select", v: ">", opts: [">", ">=", "==", "!=", "存在"] },
          { k: "value", l: "比较值", t: "text", v: "300" },
        ],
      },
    ],
  },
  {
    g: "AI",
    items: [
      {
        t: "AI 分类",
        ty: "moshan.ai.classify",
        ins: [["text", "text"]],
        outs: [
          ["text", "text"],
          ["label", "label"],
        ],
        params: [
          { k: "labels", l: "标签（逗号分隔）", t: "text", v: "技术,产品,其他" },
          {
            k: "model",
            l: "模型",
            t: "select",
            v: "本地 qwen",
            opts: ["本地 qwen", "DeepSeek", "不调用（规则）"],
          },
          {
            k: "fallback",
            l: "拿不准时",
            t: "select",
            v: "归入其他",
            opts: ["归入其他", "留空", "报错"],
          },
        ],
      },
      {
        t: "AI 摘要",
        ty: "moshan.ai.summary",
        ins: [["text", "text"]],
        outs: [["text", "text"]],
        params: [{ k: "chars", l: "目标字数", t: "num", v: 120 }],
      },
      {
        t: "向量检索",
        ty: "moshan.ai.vector",
        ins: [["text", "text"]],
        outs: [["items", "items"]],
        params: [
          { k: "index", l: "索引", t: "text", v: "reading.idx" },
          { k: "top", l: "取几条", t: "num", v: 5 },
        ],
      },
    ],
  },
  {
    g: "界面",
    items: [
      {
        t: "列表页",
        ty: "moshan.ui.list",
        ins: [["items", "items"]],
        outs: [["event", "event"]],
        params: [
          { k: "bind", l: "数据来源", t: "text", v: "save.items" },
          { k: "entry", l: "作为入口页", t: "bool", v: true },
        ],
      },
      {
        t: "详情页",
        ty: "moshan.ui.detail",
        ins: [["text", "text"]],
        outs: [["event", "event"]],
        params: [{ k: "tpl", l: "模板", t: "text", v: "article" }],
      },
      {
        t: "看板卡",
        ty: "moshan.ui.card",
        ins: [["items", "items"]],
        outs: [],
        params: [{ k: "size", l: "尺寸", t: "select", v: "中", opts: ["小", "中", "大"] }],
      },
    ],
  },
  {
    g: "动作",
    items: [
      {
        t: "写文件",
        ty: "moshan.file.write",
        ins: [["text", "text"]],
        outs: [
          ["done", "event"],
          ["items", "items"],
        ],
        params: [
          { k: "dir", l: "目录", t: "text", v: "08-阅读" },
          { k: "naming", l: "命名", t: "select", v: "日期-标题", opts: ["日期-标题", "标题", "哈希"] },
        ],
      },
      {
        t: "发通知",
        ty: "moshan.notify.push",
        ins: [["event", "event"]],
        outs: [],
        params: [
          { k: "title", l: "标题", t: "text", v: "阅读台" },
          { k: "sound", l: "提示音", t: "bool", v: false },
        ],
      },
      {
        t: "调 API",
        ty: "moshan.http.call",
        ins: [["json", "json"]],
        outs: [["json", "json"]],
        params: [
          { k: "url", l: "地址", t: "text", v: "http://127.0.0.1:8325/api/notes" },
          { k: "method", l: "方法", t: "select", v: "POST", opts: ["GET", "POST"] },
        ],
      },
    ],
  },
  {
    g: "发布",
    items: [
      {
        t: "打包插件",
        ty: "moshan.pack.plugin",
        ins: [["scene", "any"]],
        outs: [],
        params: [
          { k: "id", l: "插件 id", t: "text", v: "read-desk" },
          { k: "register", l: "登记到侧栏", t: "bool", v: true },
        ],
      },
    ],
  },
];
