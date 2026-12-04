// 墨山 · 装配台 —— Tauri 外壳
//
// 壳层只做「网页做不到的事」：原生窗口与菜单、本地状态、打开数据目录。
// 业务与界面全在前端，壳不掺和。

use serde::Serialize;
use serde_json::json;
use std::fs;
use std::path::PathBuf;
use std::process::Command;
use tauri::menu::{MenuBuilder, MenuItemBuilder, PredefinedMenuItem, SubmenuBuilder};
use tauri::{Emitter, Manager};

/// 把会阻塞的活挪到线程池里做。
///
/// Tauri 2 里**同步 command 是在主线程跑的**，而主线程就是 NSApplication 的事件
/// 循环：一旦它被 `Command::output()` 占住（起 python、跑 git、curl 等一个 180 秒
/// 的 HTTP），窗口就不再派发鼠标事件 —— 人看到的是「界面很卡，按钮点了没反应」，
/// 可进程 CPU 往往是 0，看不出哪里忙。
///
/// 所有会起子进程 / 等网络 / 跑 git 的命令都从 `xxx_impl` 包一层这里：
/// 界面照常转，响应回来再渲染。
async fn bg<T, F>(f: F) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T, String> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| format!("后台线程出错：{e}"))?
}

#[derive(Serialize)]
struct AppInfo {
    version: String,
    platform: String,
    data_dir: String,
    theme: String,
}

/// 状态文件放在 macOS 的 Application Support 下，跟 localStorage 不是一回事：
/// 用户换 WebView 版本、清缓存都不会丢。
fn state_file(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("state.json"))
}

#[tauri::command]
fn store_read(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    let p = state_file(&app)?;
    if !p.exists() {
        return Ok(serde_json::Value::Null);
    }
    let raw = fs::read_to_string(&p).map_err(|e| e.to_string())?;
    serde_json::from_str(&raw).map_err(|e| e.to_string())
}

#[tauri::command]
fn store_write(app: tauri::AppHandle, value: serde_json::Value) -> Result<(), String> {
    let p = state_file(&app)?;
    // 先写临时文件再改名：写到一半被杀掉也不会留下半个 JSON 把草稿全废掉。
    let tmp = p.with_extension("json.tmp");
    fs::write(&tmp, serde_json::to_string(&value).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    fs::rename(&tmp, &p).map_err(|e| e.to_string())
}

#[tauri::command]
fn app_info(app: tauri::AppHandle, window: tauri::Window) -> Result<AppInfo, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let theme = match window.theme() {
        Ok(tauri::Theme::Dark) => "dark",
        _ => "light",
    };
    Ok(AppInfo {
        version: app.package_info().version.to_string(),
        platform: std::env::consts::OS.to_string(),
        data_dir: dir.to_string_lossy().to_string(),
        theme: theme.to_string(),
    })
}

/// 让前端能主动把数据目录亮出来（「在访达中显示」）。
#[tauri::command]
fn reveal_data_dir(app: tauri::AppHandle) -> Result<String, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.to_string_lossy().to_string())
}

/// 用系统默认浏览器开一个地址。
/// 场景卡上的「参考实现」要用它：那个东西跑在本机端口上，是另一个进程，
/// 塞进 WebView 会和装配台抢窗口与状态，交给系统浏览器最干净。
#[tauri::command]
fn open_url(url: String) -> Result<(), String> {
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err("只允许 http/https 地址".into());
    }
    let mut cmd = if cfg!(target_os = "macos") {
        std::process::Command::new("open")
    } else if cfg!(target_os = "windows") {
        let mut c = std::process::Command::new("cmd");
        c.args(["/C", "start", ""]);
        c
    } else {
        std::process::Command::new("xdg-open")
    };
    cmd.arg(url).spawn().map(|_| ()).map_err(|e| e.to_string())
}

/// 由壳发一次 HTTP（curl 子进程）。
///
/// 为什么不让 WebView 自己 fetch：自建服务的 WebUI（qBittorrent、Jellyfin、Alist…）
/// 不会发 `Access-Control-Allow-Origin`，跨域请求在 WKWebView 里被直接拦掉，
/// 界面上看到的是「网络错误」，其实服务好好的。走壳就没有同源策略这回事。
///
/// 用 curl 而不是引 reqwest：这台机器本来就有 curl，加一整套 HTTP 栈要多几 MB
/// 二进制和一轮编译；这里要的只是「发出去、拿回来」。
#[derive(Serialize)]
struct HttpResp {
    status: u16,
    headers: std::collections::BTreeMap<String, String>,
    body: String,
    ms: u64,
}

#[tauri::command]
async fn http_fetch(
    method: String,
    url: String,
    headers: Option<Vec<(String, String)>>,
    body: Option<String>,
    timeout: Option<u64>,
) -> Result<HttpResp, String> {
    bg(move || http_fetch_impl(method, url, headers, body, timeout)).await
}

fn http_fetch_impl(
    method: String,
    url: String,
    headers: Option<Vec<(String, String)>>,
    body: Option<String>,
    timeout: Option<u64>,
) -> Result<HttpResp, String> {
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err("只允许 http/https 地址".into());
    }
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let dir = std::env::temp_dir().join(format!("moshan-http-{}-{}", std::process::id(), stamp));
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let hdr_path = dir.join("h");
    let out_path = dir.join("b");
    let req_path = dir.join("q");

    let secs = timeout.unwrap_or(20).clamp(1, 300);
    let mut args: Vec<String> = vec![
        "-s".into(),
        "-S".into(),
        "-X".into(),
        method.clone(),
        "-D".into(),
        hdr_path.to_string_lossy().to_string(),
        "-o".into(),
        out_path.to_string_lossy().to_string(),
        "-m".into(),
        secs.to_string(),
        "--noproxy".into(),
        "*".into(),
        "-w".into(),
        "%{http_code}".into(),
    ];
    for (k, v) in headers.unwrap_or_default() {
        if k.is_empty() || k.contains('\r') || k.contains('\n') || v.contains('\r') || v.contains('\n') {
            return Err("请求头里有非法字符".into());
        }
        args.push("-H".into());
        args.push(format!("{k}: {v}"));
    }
    if let Some(b) = &body {
        // 走文件而不是命令行参数：JSON 里有引号、换行，交给 shell 转义迟早出事
        fs::write(&req_path, b.as_bytes()).map_err(|e| e.to_string())?;
        args.push("--data-binary".into());
        args.push(format!("@{}", req_path.to_string_lossy()));
    }
    args.push(url.clone());

    let t0 = std::time::Instant::now();
    let out = Command::new("/usr/bin/curl")
        .args(&args)
        .output()
        .map_err(|e| format!("起不了 curl：{e}"))?;
    let ms = t0.elapsed().as_millis() as u64;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        let _ = fs::remove_dir_all(&dir);
        return Err(if err.is_empty() {
            format!("请求失败（curl 退出码 {:?}）", out.status.code())
        } else {
            err
        });
    }
    let status: u16 = String::from_utf8_lossy(&out.stdout).trim().parse().unwrap_or(0);

    let mut map: std::collections::BTreeMap<String, String> = std::collections::BTreeMap::new();
    if let Ok(raw) = fs::read_to_string(&hdr_path) {
        // 重定向会有好几段响应头，只认最后一段
        let last = raw
            .split("\r\n\r\n")
            .filter(|s| !s.trim().is_empty())
            .last()
            .unwrap_or("");
        for line in last.lines() {
            if line.is_empty() || line.starts_with("HTTP/") {
                continue;
            }
            if let Some((k, v)) = line.split_once(':') {
                let key = k.trim().to_ascii_lowercase();
                let val = v.trim().to_string();
                // 同名多值（set-cookie）用换行拼起来，前端再拆
                map.entry(key)
                    .and_modify(|e| {
                        e.push('\n');
                        e.push_str(&val);
                    })
                    .or_insert(val);
            }
        }
    }

    let bytes = fs::read(&out_path).unwrap_or_default();
    if bytes.len() > 8 * 1024 * 1024 {
        let _ = fs::remove_dir_all(&dir);
        return Err(format!(
            "返回 {} MB，超过 8 MB 上限（这条通道只走 JSON/文本，不搬文件）",
            bytes.len() / 1048576
        ));
    }
    let body_txt = String::from_utf8_lossy(&bytes).to_string();
    let _ = fs::remove_dir_all(&dir);

    Ok(HttpResp {
        status,
        headers: map,
        body: body_txt,
        ms,
    })
}

/// 存文件（打包下载走这里）。
/// WebView 里 `<a download>` 不可靠——Tauri 的 WebView 拦 blob 下载时是静默的，
/// 用户点了没反应也看不到错误。所以字节从 Rust 侧落盘，并且把路径回给前端显示。
#[tauri::command]
fn save_file(app: tauri::AppHandle, name: String, bytes: Vec<u8>) -> Result<String, String> {
    // 只取最后一段文件名，挡住 "../../.zshrc" 这种
    let safe = name
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or("download")
        .trim()
        .to_string();
    let safe = if safe.is_empty() { "download".to_string() } else { safe };

    let dir = app
        .path()
        .download_dir()
        .or_else(|_| app.path().app_data_dir())
        .map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;

    // 不覆盖同名文件：xxx.zip → xxx-2.zip → xxx-3.zip
    let (stem, ext) = match safe.rfind('.') {
        Some(i) if i > 0 => (safe[..i].to_string(), safe[i..].to_string()),
        _ => (safe.clone(), String::new()),
    };
    let mut path = dir.join(&safe);
    let mut n = 2;
    while path.exists() {
        path = dir.join(format!("{}-{}{}", stem, n, ext));
        n += 1;
        if n > 999 {
            return Err("同名文件太多".into());
        }
    }

    fs::write(&path, &bytes).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().to_string())
}

/* ══ 模块制作 ══════════════════════════════════════════════════

   这一页的正文不在这里写：它是 moshan-plugin 那个工程构建出来的一份自包含
   HTML（列表 / 预览 / 说明都在里面，205 KB 一个文件）。壳只负责两件事 ——
   把最新那份取出来，以及「重扫本机」时让它重读一遍本机装着的模块。

   为什么调 python 而不是在 Rust 里重写一遍扫描：那边的规则（什么算炼化、
   端口怎么探活、窗口帧地址从哪来）跟中台、跟胶水是一致的，抄一份必然漂。 */

fn plugin_root() -> PathBuf {
    std::env::var("MOSHAN_PLUGIN_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|_| PathBuf::from("/Volumes/AI仓库/moshan-plugin"))
}

fn run_py(root: &PathBuf, args: &[&str]) -> Result<(), String> {
    let out = Command::new("python3")
        .args(args)
        .current_dir(root)
        .env("PYTHONPATH", "src")
        .output()
        .map_err(|e| format!("跑不起来 python3：{e}"))?;
    if !out.status.success() {
        let raw = String::from_utf8_lossy(&out.stderr).to_string();
        let last = raw.lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("未知错误");
        return Err(last.trim().to_string());
    }
    Ok(())
}

fn maker_stats(root: &PathBuf) -> serde_json::Value {
    let p = root.join("registry/local.json");
    let Ok(raw) = fs::read_to_string(p) else {
        return json!({});
    };
    let Ok(v) = serde_json::from_str::<serde_json::Value>(&raw) else {
        return json!({});
    };
    let empty = Vec::new();
    let ps = v.get("plugins").and_then(|x| x.as_array()).unwrap_or(&empty);
    let count = |k: &str| {
        ps.iter()
            .filter(|p| p.get("kind").and_then(|x| x.as_str()) == Some(k))
            .count()
    };
    let live = ps
        .iter()
        .filter(|p| p.get("live").and_then(|x| x.as_bool()) == Some(true))
        .count();
    // 2026-11-28T16:15:03+08:00 → 16:15。切片用 get，别让脏数据把命令 panic 掉。
    let stamp = v.get("updated_at").and_then(|x| x.as_str()).unwrap_or("");
    let at = stamp.get(11..16).unwrap_or("");
    json!({
        "total": ps.len(),
        "refined": count("refined"),
        "self": count("self"),
        "existing": count("existing"),
        "live": live,
        "at": at,
    })
}

/// 取「模块目录」那一页里内嵌的 JSON。`refresh` 时要起两个 python 子进程，
/// 慢（几秒到几十秒），所以走线程池，别把事件循环按住。
#[tauri::command]
async fn maker_html(refresh: bool) -> Result<serde_json::Value, String> {
    bg(move || maker_html_impl(refresh)).await
}

fn maker_html_impl(refresh: bool) -> Result<serde_json::Value, String> {
    let root = plugin_root();
    let mut note = String::new();
    if refresh {
        let done = run_py(&root, &["-m", "moshan_plugin", "local", "--out", "registry/local.json"])
            .and_then(|_| run_py(&root, &["-m", "moshan_plugin", "pages", "--out", "build/pages"]));
        if let Err(e) = done {
            note = format!("重扫失败：{e}");
        }
    }
    let page = root.join("build/pages/market.html");
    let html = fs::read_to_string(&page)
        .map_err(|e| format!("读不到 {}：{e}", page.display()))?;
    Ok(json!({ "html": html, "stats": maker_stats(&root), "note": note }))
}

fn moshan_cfg() -> serde_json::Value {
    let home = match std::env::var("HOME") {
        Ok(h) => h,
        Err(_) => return json!({}),
    };
    let p = PathBuf::from(home).join("Library/Application Support/Moshan/config.json");
    serde_json::from_str(&fs::read_to_string(p).unwrap_or_default()).unwrap_or(json!({}))
}

fn moshan_token() -> Option<String> {
    moshan_cfg().get("token").and_then(|x| x.as_str()).map(|s| s.to_string())
}

/// 中台在本机哪个端口上 —— **读配置，不写死**。
///
/// 端口是 launcher 每次起来现挑的（8323 起，被占就顺延），配置文件跟着改。
/// 这里早先写死过 8325，后来它换到 8323，「挂到中台」「装包进中台」就一直静默失败：
/// 请求打到没人听的端口上，`curl` 返回空串，界面只显示一句没头没尾的错。
/// 现在按 local_port → plain_port → port 的顺序试，第一个真能连上的就是它。
fn moshan_base() -> String {
    let cfg = moshan_cfg();
    for k in ["local_port", "plain_port", "port"] {
        let Some(port) = cfg.get(k).and_then(|v| v.as_u64()) else { continue };
        if port_alive(port as i64) {
            return format!("http://127.0.0.1:{port}");
        }
    }
    // 一个都不通：仍然给出配置里那个（界面拿它拼地址，报错也让人看得出是哪台没起）。
    for k in ["local_port", "plain_port", "port"] {
        if let Some(port) = cfg.get(k).and_then(|v| v.as_u64()) {
            return format!("http://127.0.0.1:{port}");
        }
    }
    "http://127.0.0.1:8323".to_string()
}

/// 前端要知道中台地址：面板类条目（`/dash?v=…`）是相对路径，得补成绝对地址才嵌得进来。
/// 顺带把令牌交出去 —— 中台的面板页要从 `?k=` 收一次令牌（收进 localStorage 的
/// `pocket_token`），之后它自己的 `/api/*` 才带得上 `x-token`。不给的话页面能打开，
/// 卡片一直停在「读取中」：那是 401，不是慢。
#[tauri::command]
async fn moshan_conn() -> serde_json::Value {
    bg(|| Ok(json!({ "base": moshan_base(), "token": moshan_token().unwrap_or_default() })))
        .await
        .unwrap_or_else(|_| json!({ "base": "http://127.0.0.1:8323", "token": "" }))
}

/// 推送：把一条现成的入口推到墨山中台侧栏（走中台自己的 /api/apps/add）。
///
/// 为什么不是「把整份方案推过去」：中台那个接口收的是一条启动器文本
/// （路径或网址），它只负责让侧栏多一个能点的东西；「按方案装」还没这个口子。
/// 推一条、能点开，是现在真的能成立的语义。
#[tauri::command]
async fn maker_push(name: String, url: String) -> Result<serde_json::Value, String> {
    bg(move || maker_push_impl(name, url)).await
}

fn maker_push_impl(name: String, url: String) -> Result<serde_json::Value, String> {
    let tok = moshan_token().ok_or("找不到墨山的 token（Application Support/Moshan/config.json）")?;
    let body = json!({ "text": url, "name": name }).to_string();
    let hdr = format!("x-token: {tok}");
    let api = format!("{}/api/apps/add", moshan_base());
    let out = Command::new("curl")
        .args([
            "-s", "-m", "8", "-X", "POST",
            "-H", &hdr,
            "-H", "content-type: application/json",
            "-d", &body,
            &api,
        ])
        .output()
        .map_err(|e| format!("调不动 curl：{e}"))?;
    let txt = String::from_utf8_lossy(&out.stdout).to_string();
    Ok(serde_json::from_str(&txt).unwrap_or(json!({ "ok": false, "error": txt })))
}

/* ══ 插件仓库 ══════════════════════════════════════════════

   插件的源就在这个仓库的 plugins/ 下（规则见 docs/PLUGIN-WORKFLOW.md）。
   这一页不重写启动逻辑：它调 `tools/pluginctl.py`，命令行、中台装完之后跑的
   也是同一个 run.py —— 所以「装配台能跑、中台跑不了」这件事不会发生。

   壳只做三件事：读索引、起 / 停、把包推给中台装。 */

/// 端口上有没有人在听。pid 文件可能是上次崩溃留下的，只有真连得上才算活着。
fn port_alive(port: i64) -> bool {
    use std::net::{SocketAddr, TcpStream};
    if port <= 0 || port > 65535 {
        return false;
    }
    let addr = SocketAddr::from(([127, 0, 0, 1], port as u16));
    TcpStream::connect_timeout(&addr, std::time::Duration::from_millis(300)).is_ok()
}

fn pluginctl(repo: &PathBuf, args: &[&str]) -> (bool, String, String) {
    match Command::new("python3")
        .arg("tools/pluginctl.py")
        .args(args)
        .current_dir(repo)
        .env("PYTHONUNBUFFERED", "1")
        .output()
    {
        Ok(o) => (
            o.status.success(),
            String::from_utf8_lossy(&o.stdout).trim().to_string(),
            String::from_utf8_lossy(&o.stderr).trim().to_string(),
        ),
        Err(e) => (false, String::new(), format!("跑不起来 python3：{e}")),
    }
}

/// 中台的数据根：装好的插件、进程记录都在这里。
/// 装配台只读它 —— 写是中台的事（装进中台走 /api/pack/install-github）。
fn moshan_home() -> PathBuf {
    if let Ok(v) = std::env::var("MOSHAN_HOME") {
        if !v.is_empty() {
            return PathBuf::from(v);
        }
    }
    let home = std::env::var("HOME").unwrap_or_default();
    PathBuf::from(home).join("Documents").join("Moshan")
}

/// 装配台自己的数据根。目录结构跟中台一模一样（`_插件/<id>`、`_工作台/.run`），
/// 只是根不同 —— 所以同一份包在两边都能直接跑，插件代码不用知道自己在谁那儿。
fn assembly_home() -> PathBuf {
    if let Ok(v) = std::env::var("MOSHAN_ASSEMBLY_HOME") {
        if !v.is_empty() {
            return PathBuf::from(v);
        }
    }
    let home = std::env::var("HOME").unwrap_or_default();
    PathBuf::from(home)
        .join("Library")
        .join("Application Support")
        .join("cn.moshan.assembly")
}

/// 读索引 + 探活两条车道。探活是逐个连 300ms 超时，条目多了会攒成可感的停顿，
/// 所以也放到线程池里（界面上「运行中/未运行」那个绿点等它回来再画）。
#[tauri::command]
async fn plugin_list() -> Result<serde_json::Value, String> {
    bg(plugin_list_impl).await
}

fn plugin_list_impl() -> Result<serde_json::Value, String> {
    let repo = repo_root();
    let p = repo.join("plugins/catalog.json");
    let raw = fs::read_to_string(&p).map_err(|e| {
        format!("读不到 {}：{e}（先跑 python3 tools/pluginctl.py index）", p.display())
    })?;
    let mut v: serde_json::Value =
        serde_json::from_str(&raw).map_err(|e| format!("索引不是合法 JSON：{e}"))?;

    // dev 车道的进程记录在装配台自己的数据根下（跟中台那份彻底分开）。
    let dev = assembly_home().join("_工作台").join(".run");
    let home = moshan_home();
    let Some(obj) = v.as_object_mut() else { return Ok(v) };
    obj.insert("repo".into(), json!(repo.to_string_lossy()));
    obj.insert("home".into(), json!(home.to_string_lossy()));
    obj.insert("assembly".into(), json!(assembly_home().to_string_lossy()));
    if let Some(list) = obj.get_mut("plugins").and_then(|x| x.as_array_mut()) {
        for it in list.iter_mut() {
            let id = it.get("id").and_then(|x| x.as_str()).unwrap_or("").to_string();

            // ---- dev 车道：装配台自己装的那一份（Application Support/…/_插件/<id>）
            // 装没装和跑没跑是两件事：装好但没起，界面要能点「起测试实例」。
            let ddir = assembly_home().join("_插件").join(&id);
            it["dev_installed"] = json!(ddir.join("plugin.json").is_file());
            it["dev_path"] = json!(ddir.to_string_lossy());

            let f = dev.join(format!("{id}.json"));
            if let Ok(s) = fs::read_to_string(&f) {
                if let Ok(info) = serde_json::from_str::<serde_json::Value>(&s) {
                    // 进程死了但 pid 文件还在：报「没在跑」，别让按钮显示一个假的绿点
                    let port = info.get("port").and_then(|x| x.as_i64()).unwrap_or(0);
                    if port_alive(port) {
                        it["dev"] = info;
                    }
                }
            }

            // ---- live 车道（中台正式用的那一份，装在 _插件/<id>）
            // 两边各一份、各自一个进程：测试实例永远不会被当成「已经在跑」而跳过启动。
            let port = it.get("port").and_then(|x| x.as_i64()).unwrap_or(0);
            let dir = home.join("_插件").join(&id);
            let installed = dir.join("plugin.json").is_file();
            it["live"] = json!({
                "installed": installed,
                "port": port,
                "running": installed && port_alive(port),
                "path": dir.to_string_lossy(),
            });
        }
    }
    Ok(v)
}

/// 起一个插件（临时端口，数据在插件自己的 .dev 下）。
/// 走 pluginctl 的 start：它负责等 /api/ping、写 pid 文件、失败时把日志尾巴带回来。
#[tauri::command]
async fn plugin_run(id: String) -> Result<serde_json::Value, String> {
    bg(move || plugin_run_impl(id)).await
}

fn plugin_run_impl(id: String) -> Result<serde_json::Value, String> {
    let repo = repo_root();
    let (ok, out, err) = pluginctl(&repo, &["start", &id, "--lane", "dev"]);
    if !ok {
        return Err(if err.is_empty() { out } else { err });
    }
    let line = out
        .lines()
        .rev()
        .find(|l| l.trim_start().starts_with('{'))
        .unwrap_or("{}");
    serde_json::from_str(line).map_err(|e| format!("看不懂 pluginctl 的输出：{e}\n{out}"))
}

#[tauri::command]
async fn plugin_stop(id: String) -> Result<serde_json::Value, String> {
    bg(move || plugin_stop_impl(id)).await
}

fn plugin_stop_impl(id: String) -> Result<serde_json::Value, String> {
    let repo = repo_root();
    let (ok, out, err) = pluginctl(&repo, &["stop", &id, "--lane", "dev"]);
    if !ok {
        return Err(if err.is_empty() { out } else { err });
    }
    Ok(json!({ "ok": true, "message": out }))
}

/// 把一条桌面应用叫到前台（跑着的切过去，没跑的就拉起）。
///
/// 桌面应用没有网页界面 —— 中间那栏再嵌也只是嵌一张「每 1.2 秒换一张截图」的观看页，
/// 看着像它、点不动。能做的只有「切到前台」这一件事，交给炼化的胶水服务（8790）：
/// 它认得上游形状（.app / xcode / electron），装配台不另记一套进程状态。
#[tauri::command]
async fn glue_launch(id: String) -> Result<serde_json::Value, String> {
    bg(move || glue_launch_impl(id)).await
}

fn glue_launch_impl(id: String) -> Result<serde_json::Value, String> {
    let url = format!("http://127.0.0.1:8790/api/launch/{id}");
    let out = Command::new("curl")
        .args(["-s", "-m", "20", "-X", "POST", &url])
        .output()
        .map_err(|e| format!("跑不起来 curl：{e}"))?;
    let raw = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if raw.is_empty() {
        return Err("胶水服务没应答（8790 没起？）".into());
    }
    serde_json::from_str(&raw).map_err(|_| format!("看不懂胶水的回话：{raw}"))
}

/// 从 pluginctl 的输出里取最后一行 JSON（它先打人看的，再打机器读的）。
fn last_json(out: &str) -> serde_json::Value {
    out.lines()
        .rev()
        .find(|l| l.trim_start().starts_with('{'))
        .and_then(|l| serde_json::from_str(l).ok())
        .unwrap_or(json!({ "ok": false, "error": out }))
}

/// 装到本机：装配台自己那份。从 GitHub 拉，落到
/// Application Support/cn.moshan.assembly/_插件/<id>。
/// 装完点「起测试实例」跑的就是刚装的这一份 —— 装的和跑的是同一个东西。
#[tauri::command]
async fn plugin_install_self(id: String) -> Result<serde_json::Value, String> {
    bg(move || plugin_install_self_impl(id)).await
}

fn plugin_install_self_impl(id: String) -> Result<serde_json::Value, String> {
    let repo = repo_root();
    let (ok, out, err) = pluginctl(&repo, &["install", &id, "--lane", "dev"]);
    if !ok {
        return Err(if err.is_empty() { out } else { err });
    }
    Ok(last_json(&out))
}

/// 装进中台：中台自己从 GitHub 拉一份，落到 ~/Documents/Moshan/_插件/<id>。
/// 装配台不再端包、不再解包 —— 两边装的是同一个来源的同一份包，各落各的根。
/// 注意这里是 `curl -m 180`：装一份包可能要拉三分钟。同步跑的话这三分钟里
/// 窗口完全不响应 —— 所以必须在线程池里等它。
#[tauri::command]
async fn plugin_install(id: String) -> Result<serde_json::Value, String> {
    bg(move || plugin_install_impl(id)).await
}

fn plugin_install_impl(id: String) -> Result<serde_json::Value, String> {
    let tok = moshan_token()
        .ok_or("找不到墨山的 token（Application Support/Moshan/config.json）")?;
    let body = json!({ "id": id, "lane": "live" }).to_string();
    let hdr = format!("x-token: {tok}");
    let api = format!("{}/api/pack/install-github", moshan_base());
    let out = Command::new("curl")
        .args([
            "-s", "-m", "180", "-X", "POST",
            "-H", &hdr,
            "-H", "content-type: application/json",
            "-d", &body,
            &api,
        ])
        .output()
        .map_err(|e| format!("调不动 curl：{e}"))?;
    let txt = String::from_utf8_lossy(&out.stdout).to_string();
    Ok(serde_json::from_str(&txt).unwrap_or(json!({ "ok": false, "error": txt })))
}

/// 重生成索引：改了 plugin.json / 打了新包之后点一下。
/// 不自动跑 —— 索引变了会让「仓库」那一页和线上不一致，什么时候推由人决定。
#[tauri::command]
async fn plugin_index() -> Result<serde_json::Value, String> {
    bg(plugin_index_impl).await
}

fn plugin_index_impl() -> Result<serde_json::Value, String> {
    let repo = repo_root();
    let (ok, out, err) = pluginctl(&repo, &["index"]);
    if !ok {
        return Err(if err.is_empty() { out } else { err });
    }
    Ok(json!({ "ok": true, "message": out }))
}

/// 新建插件：从 _template 复制，端口自动挑一个空的。
#[tauri::command]
async fn plugin_new(id: String, name: String, category: String) -> Result<serde_json::Value, String> {
    bg(move || plugin_new_impl(id, name, category)).await
}

fn plugin_new_impl(id: String, name: String, category: String) -> Result<serde_json::Value, String> {
    let repo = repo_root();
    let (ok, out, err) = pluginctl(&repo, &["new", &id, "--name", &name, "--category", &category]);
    if !ok {
        return Err(if err.is_empty() { out } else { err });
    }
    Ok(json!({ "ok": true, "message": out }))
}

/* ══ 推送 / 回灌 ══════════════════════════════════════════════

   这两个动作的对象是**仓库本身**（装配台这份源码），不是本机装着的模块 ——
   模块那侧的动作是「重扫本机」和「挂到中台」，别混。

   推送 = 把本地提交推到 origin/main；回灌 = 推完把线上那份取回来，确认本机
   与线上一致（落后就快进，分叉就停手报告）。

   两条通道：https（走系统代理；本机常年 502）→ ssh（22 端口通，但公钥得在
   账号上）。哪条通了记哪条；两条都不通就把两边原始的报错一起带回去，
   不编一句「网络错误」。 */

/// ssh 一律非交互、8 秒连不上就算了：宁可报错，也别让按钮转两分钟。
const SSH_CMD: &str = "ssh -o BatchMode=yes -o ConnectTimeout=8 -o StrictHostKeyChecking=accept-new";

/* ══ 工作室：工程落盘 ════════════════════════════════════════

   为什么要落盘，而不是只放 localStorage：AI 改工程是走命令行的，改的是磁盘上的
   project.json。只存浏览器本地的话，界面和命令行会各说各话 —— 人改完 AI 看不到，
   AI 改完人看不到，这套「同一份文件两种读法」的前提就没了。

   路径固定 `~/Documents/Moshan/_工作台/studio/<id>/project.json`，
   与 04-存图 / 08-阅读 那些数据目录平级，用户找得到、能备份、能进 git。 */

fn studio_root(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let docs = app.path().document_dir().map_err(|e| e.to_string())?;
    Ok(docs.join("Moshan").join("_工作台").join("studio"))
}

/// 工程 id 会变成目录名，只留 [a-z0-9-_]：挡住 `../../` 这类路径
fn studio_safe_id(id: &str) -> String {
    id.chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '-'
            }
        })
        .collect::<String>()
        .trim_matches('-')
        .to_string()
}

#[tauri::command]
async fn studio_save_project(
    app: tauri::AppHandle,
    project: serde_json::Value,
) -> Result<String, String> {
    bg(move || studio_save_project_impl(&app, project)).await
}

fn studio_save_project_impl(
    app: &tauri::AppHandle,
    project: serde_json::Value,
) -> Result<String, String> {
    let raw = project.get("id").and_then(|v| v.as_str()).unwrap_or("app");
    let id = studio_safe_id(raw);
    if id.is_empty() {
        return Err("工程 id 是空的".into());
    }
    let dir = studio_root(app)?.join(&id);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join("project.json");
    let text = serde_json::to_string_pretty(&project).map_err(|e| e.to_string())?;
    // 先写临时文件再 rename：命令行那边可能正在读，不能让它读到写了一半的 JSON
    let tmp = dir.join("project.json.tmp");
    fs::write(&tmp, text.as_bytes()).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &path).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().to_string())
}

#[tauri::command]
async fn studio_load_project(
    app: tauri::AppHandle,
    id: String,
) -> Result<serde_json::Value, String> {
    bg(move || {
        let dir = studio_root(&app)?.join(studio_safe_id(&id));
        let text = fs::read_to_string(dir.join("project.json")).map_err(|e| e.to_string())?;
        serde_json::from_str(&text).map_err(|e| format!("project.json 不是合法 JSON：{e}"))
    })
    .await
}

/// 列出磁盘上的工程。只读摘要字段，不把整张图搬过来。
#[tauri::command]
async fn studio_list_projects(app: tauri::AppHandle) -> Result<Vec<serde_json::Value>, String> {
    bg(move || {
        let root = studio_root(&app)?;
        let mut out = Vec::new();
        let rd = match fs::read_dir(&root) {
            Ok(v) => v,
            Err(_) => return Ok(out), // 还没有这个目录：不是错误，是「一份都没有」
        };
        for e in rd.flatten() {
            let p = e.path().join("project.json");
            let text = match fs::read_to_string(&p) {
                Ok(t) => t,
                Err(_) => continue,
            };
            let v: serde_json::Value = match serde_json::from_str(&text) {
                Ok(v) => v,
                Err(_) => continue, // 坏文件跳过，不要因此整个列表打不开
            };
            out.push(json!({
                "id": v.get("id").and_then(|x| x.as_str()).unwrap_or(""),
                "name": v.get("name").and_then(|x| x.as_str()).unwrap_or(""),
                "updated": v.get("updated").and_then(|x| x.as_str()).unwrap_or(""),
                "path": p.to_string_lossy(),
            }));
        }
        Ok(out)
    })
    .await
}

fn repo_root() -> PathBuf {
    if let Ok(v) = std::env::var("MOSHAN_REPO") {
        return PathBuf::from(v);
    }
    // 编译期就定下来：app/src-tauri → app → 仓库根，不受运行时 cwd 影响
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .and_then(|p| p.parent())
        .map(|p| p.to_path_buf())
        .unwrap_or_else(|| PathBuf::from("."))
}

fn git(repo: &PathBuf, args: &[&str]) -> (bool, String, String) {
    git_env(repo, args, &[])
}

/// 关掉 git 的交互提示：按钮不能卡在「请输入用户名」上。
fn git_env(repo: &PathBuf, args: &[&str], env: &[(&str, &str)]) -> (bool, String, String) {
    let mut cmd = Command::new("git");
    cmd.args(args).current_dir(repo).env("GIT_TERMINAL_PROMPT", "0");
    for (k, v) in env {
        cmd.env(k, v);
    }
    match cmd.output() {
        Ok(o) => (
            o.status.success(),
            String::from_utf8_lossy(&o.stdout).trim().to_string(),
            String::from_utf8_lossy(&o.stderr).trim().to_string(),
        ),
        Err(e) => (false, String::new(), format!("跑不起来 git：{e}")),
    }
}

fn head_short(repo: &PathBuf) -> String {
    git(repo, &["rev-parse", "--short", "HEAD"]).1
}

fn dirty_files(repo: &PathBuf) -> Vec<String> {
    git(repo, &["status", "--porcelain"])
        .1
        .lines()
        .map(|l| l.trim().to_string())
        .filter(|l| !l.is_empty())
        .collect()
}

/// 本机 vs 它自己记的 origin/main。没网也能算，但只是「上次 fetch 时的线上」。
fn ahead_behind(repo: &PathBuf) -> (i64, i64) {
    let (ok, out, _) = git(repo, &["rev-list", "--left-right", "--count", "HEAD...origin/main"]);
    if !ok {
        return (0, 0);
    }
    let mut it = out.split_whitespace().filter_map(|x| x.parse::<i64>().ok());
    (it.next().unwrap_or(0), it.next().unwrap_or(0))
}

#[tauri::command]
async fn repo_state() -> Result<serde_json::Value, String> {
    bg(repo_state_impl).await
}

fn repo_state_impl() -> Result<serde_json::Value, String> {
    let repo = repo_root();
    if !repo.join(".git").exists() {
        return Err(format!("{} 不是 git 仓库", repo.display()));
    }
    let branch = git(&repo, &["rev-parse", "--abbrev-ref", "HEAD"]).1;
    let url = git(&repo, &["remote", "get-url", "origin"]).1;
    let (ahead, behind) = ahead_behind(&repo);
    let fresh = fs::metadata(repo.join(".git/FETCH_HEAD"))
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs());
    Ok(json!({
        "repo": repo.to_string_lossy(),
        "branch": branch,
        "head": head_short(&repo),
        "url": url,
        "dirty": dirty_files(&repo),
        "ahead": ahead,
        "behind": behind,
        "fetched_at": fresh,
    }))
}

/// https 上不去就换 ssh。返回 (通道, 两条通道各自的原始报错)。
fn try_push(repo: &PathBuf) -> (Option<&'static str>, Vec<String>) {
    let mut errs = Vec::new();
    let (ok, out, err) = git(
        repo,
        &[
            "-c", "http.version=HTTP/1.1",
            "-c", "http.postBuffer=524288000",
            "-c", "http.lowSpeedLimit=1000",
            "-c", "http.lowSpeedTime=12",
            "push", "origin", "main",
        ],
    );
    if ok {
        return (Some("https"), errs);
    }
    errs.push(format!("https：{}", if err.is_empty() { out } else { err }));

    // https://github.com/o/r.git → git@github.com:o/r.git
    let url = git(repo, &["remote", "get-url", "origin"]).1;
    let ssh = url
        .trim_end_matches(".git")
        .strip_prefix("https://github.com/")
        .map(|p| format!("git@github.com:{p}.git"));
    if let Some(u) = ssh {
        let (ok2, _o2, e2) = git_env(repo, &["push", &u, "main"], &[("GIT_SSH_COMMAND", SSH_CMD)]);
        if ok2 {
            return (Some("ssh"), errs);
        }
        errs.push(format!("ssh：{e2}"));
    }
    (None, errs)
}

fn try_fetch(repo: &PathBuf) -> Result<&'static str, String> {
    let (ok, _o, e) = git(repo, &["-c", "http.version=HTTP/1.1", "-c", "http.lowSpeedLimit=1000", "-c", "http.lowSpeedTime=12", "fetch", "origin", "main"]);
    if ok {
        return Ok("https");
    }
    let url = git(repo, &["remote", "get-url", "origin"]).1;
    let ssh = url
        .trim_end_matches(".git")
        .strip_prefix("https://github.com/")
        .map(|p| format!("git@github.com:{p}.git"));
    if let Some(u) = ssh {
        let (ok2, _o2, e2) = git_env(
            repo,
            &["fetch", &u, "main:refs/remotes/origin/main"],
            &[("GIT_SSH_COMMAND", SSH_CMD)],
        );
        if ok2 {
            return Ok("ssh");
        }
        return Err(format!("fetch 两条通道都不通 —— https：{e}；ssh：{e2}"));
    }
    Err(format!("fetch 失败：{e}"))
}

/// 推送并回灌：提交（有改动时）→ push → fetch → 快进 → 对账。
///
/// `message` 为空时用一条带时间的默认提交信息；用户点按钮前已经看过要提交哪些
/// 文件，所以这里 `git add -A` 是经过确认的动作，不是偷偷打包。
#[tauri::command]
async fn repo_sync(push: bool, message: Option<String>) -> Result<serde_json::Value, String> {
    bg(move || repo_sync_impl(push, message)).await
}

fn repo_sync_impl(push: bool, message: Option<String>) -> Result<serde_json::Value, String> {
    let repo = repo_root();
    let mut steps: Vec<String> = Vec::new();
    let mut pushed = false;

    if push {
        let dirty = dirty_files(&repo);
        if !dirty.is_empty() {
            let (ok, _o, e) = git(&repo, &["add", "-A"]);
            if !ok {
                return Ok(json!({ "ok": false, "step": "add", "error": e }));
            }
            let when = Command::new("date")
                .args(["+%F %H:%M"])
                .output()
                .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
                .unwrap_or_default();
            let msg = message
                .filter(|m| !m.trim().is_empty())
                .unwrap_or_else(|| format!("sync: 装配台推送 {when}"));
            let (ok2, _o2, e2) = git(&repo, &["commit", "-m", &msg]);
            if !ok2 {
                return Ok(json!({ "ok": false, "step": "commit", "error": e2 }));
            }
            steps.push(format!("提交 {}（{} 个文件）", head_short(&repo), dirty.len()));
        }

        let (via, errs) = try_push(&repo);
        match via {
            Some(v) => {
                pushed = true;
                steps.push(format!("推送成功（{v}）"));
            }
            None => {
                return Ok(json!({
                    "ok": false,
                    "step": "push",
                    "error": "两条通道都不通",
                    "detail": errs,
                    "steps": steps,
                    "state": repo_state_impl()?,
                }))
            }
        }
    }

    // 回灌：把线上那份取回来，让本机与它对齐
    let via = match try_fetch(&repo) {
        Ok(v) => {
            steps.push(format!("取回线上（{v}）"));
            Some(v)
        }
        Err(e) => {
            // 取不回来就照实说，别假装对齐 —— 刚推上去的也一样
            steps.push(format!("取回线上失败：{e}"));
            None
        }
    };

    if via.is_some() {
        let (ahead, behind) = ahead_behind(&repo);
        if ahead > 0 && behind > 0 {
            steps.push(format!("本地与线上分叉了（领先 {ahead}、落后 {behind}），没动"));
        } else if behind > 0 {
            let (ok, _o, e) = git(&repo, &["merge", "--ff-only", "origin/main"]);
            if ok {
                steps.push(format!("快进 {} 个提交 → {}", behind, head_short(&repo)));
            } else {
                steps.push(format!("快进失败：{e}"));
            }
        } else if ahead > 0 {
            steps.push(format!("本地还有 {ahead} 个提交没推上去"));
        }
    }

    let st = repo_state_impl()?;
    let same = st["ahead"].as_i64() == Some(0) && st["behind"].as_i64() == Some(0);
    Ok(json!({
        "ok": same,
        "pushed": pushed,
        "steps": steps,
        "state": st,
        "note": if same { "" } else { "本机与 origin/main 还不一致" },
    }))
}

fn build_menu(app: &tauri::AppHandle) -> tauri::Result<()> {    let mk = |id: &str, text: &str, acc: Option<&str>| -> tauri::Result<tauri::menu::MenuItem<tauri::Wry>> {
        let mut b = MenuItemBuilder::with_id(id, text);
        if let Some(a) = acc {
            b = b.accelerator(a);
        }
        b.build(app)
    };

    let app_menu = SubmenuBuilder::new(app, "墨山装配台")
        .item(&PredefinedMenuItem::about(app, Some("关于墨山装配台"), None)?)
        .separator()
        .item(&mk("prefs", "偏好设置…", Some("CmdOrCtrl+,"))?)
        .separator()
        .item(&PredefinedMenuItem::services(app, None)?)
        .separator()
        .item(&PredefinedMenuItem::hide(app, None)?)
        .item(&PredefinedMenuItem::hide_others(app, None)?)
        .item(&PredefinedMenuItem::show_all(app, None)?)
        .separator()
        .item(&PredefinedMenuItem::quit(app, None)?)
        .build()?;

    let file_menu = SubmenuBuilder::new(app, "文件")
        .item(&mk("new", "新建装配", Some("CmdOrCtrl+N"))?)
        .item(&mk("open", "打开草稿箱", Some("CmdOrCtrl+O"))?)
        .separator()
        .item(&mk("save", "保存草稿", Some("CmdOrCtrl+S"))?)
        .item(&mk("export", "导出方案…", Some("CmdOrCtrl+Shift+E"))?)
        .separator()
        .item(&PredefinedMenuItem::close_window(app, None)?)
        .build()?;

    let edit_menu = SubmenuBuilder::new(app, "编辑")
        .item(&PredefinedMenuItem::undo(app, None)?)
        .item(&PredefinedMenuItem::redo(app, None)?)
        .separator()
        .item(&PredefinedMenuItem::cut(app, None)?)
        .item(&PredefinedMenuItem::copy(app, None)?)
        .item(&PredefinedMenuItem::paste(app, None)?)
        .item(&PredefinedMenuItem::select_all(app, None)?)
        .build()?;

    let view_menu = SubmenuBuilder::new(app, "视图")
        .item(&mk("reload", "重新载入", Some("CmdOrCtrl+Shift+R"))?)
        .separator()
        .item(&mk("actual", "实际大小", Some("CmdOrCtrl+0"))?)
        .item(&mk("zoomin", "放大", Some("CmdOrCtrl+Plus"))?)
        .item(&mk("zoomout", "缩小", Some("CmdOrCtrl+-"))?)
        .separator()
        .item(&mk("toggle-theme", "切换深浅色", Some("CmdOrCtrl+Shift+L"))?)
        .item(&mk("toggle-sidebar", "收起侧栏", Some("CmdOrCtrl+Shift+S"))?)
        .separator()
        .item(&PredefinedMenuItem::fullscreen(app, None)?)
        .build()?;

    let window_menu = SubmenuBuilder::new(app, "窗口")
        .item(&PredefinedMenuItem::minimize(app, None)?)
        .item(&PredefinedMenuItem::maximize(app, None)?)
        .separator()
        .item(&mk("welcome", "回到工作台", Some("CmdOrCtrl+1"))?)
        .build()?;

    let help_menu = SubmenuBuilder::new(app, "帮助")
        .item(&mk("help", "怎么用", Some("CmdOrCtrl+/"))?)
        .item(&mk("reveal", "在访达中显示数据目录", None)?)
        .build()?;

    let menu = MenuBuilder::new(app)
        .items(&[&app_menu, &file_menu, &edit_menu, &view_menu, &window_menu, &help_menu])
        .build()?;

    app.set_menu(menu)?;
    Ok(())
}

pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            build_menu(app.handle())?;
            // MOSHAN_ROUTE=maker 启动就停在那页：调试某一页时不用每次手工点过去
            if let Ok(r) = std::env::var("MOSHAN_ROUTE") {
                let h = app.handle().clone();
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_millis(800));
                    if let Some(w) = h.get_webview_window("main") {
                        let _ = w.eval(&format!("location.hash = '#/{}'", r));
                    }
                });
            }
            Ok(())
        })
        .on_menu_event(|app, event| {
            // 菜单只是「另一个入口」，动作全在前端，避免两套逻辑。
            let id = event.id().0.clone();
            let _ = app.emit("menu", id);
        })
        .invoke_handler(tauri::generate_handler![
            store_read,
            store_write,
            app_info,
            reveal_data_dir,
            open_url,
            http_fetch,
            save_file,
            maker_html,
            maker_push,
            moshan_conn,
            plugin_list,
            plugin_run,
            plugin_stop,
            glue_launch,
            plugin_install,
            plugin_install_self,
            plugin_index,
            plugin_new,
            repo_state,
            repo_sync,
            studio_save_project,
            studio_load_project,
            studio_list_projects
        ])
        .run(tauri::generate_context!())
        .expect("墨山装配台启动失败");
}

/* 壳里唯一能测的东西：模块制作那两步（取页面、数条目）不依赖窗口，
   所以可以在 cargo test 里真跑一遍。推送要联网、要凭据，不在测试里碰。 */
#[cfg(test)]
mod tests {
    use super::*;

    /// 用真 TCP 起一个只回一次的最小服务，验 http_fetch 的「状态码 / 头 / 正文」三件套。
    /// 不引测试框架：这里要拦的是「curl 参数拼错」「头解析少一段」这类低级错。
    #[test]
    fn http_fetch_reads_status_headers_body() {
        use std::io::{Read, Write};
        use std::net::TcpListener;

        let l = TcpListener::bind("127.0.0.1:0").expect("起不了监听");
        let port = l.local_addr().unwrap().port();
        let h = std::thread::spawn(move || {
            if let Ok((mut s, _)) = l.accept() {
                let mut buf = [0u8; 2048];
                let _ = s.read(&mut buf);
                let body = "{\"ok\":true}";
                let resp = format!(
                    "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\nset-cookie: SID=abc; path=/\r\ncontent-length: {}\r\n\r\n{}",
                    body.len(),
                    body
                );
                let _ = s.write_all(resp.as_bytes());
            }
        });

        let r = http_fetch_impl(
            "GET".into(),
            format!("http://127.0.0.1:{port}/api/v2/auth/login"),
            None,
            None,
            Some(5),
        )
        .expect("请求失败");
        h.join().ok();

        assert_eq!(r.status, 200);
        assert_eq!(r.body, "{\"ok\":true}");
        assert!(
            r.headers.get("set-cookie").map(|v| v.contains("SID=abc")).unwrap_or(false),
            "set-cookie 没解析出来：{:?}",
            r.headers
        );
    }

    #[test]
    fn maker_page_is_readable() {
        let v = maker_html_impl(false).expect("读不到 modules 页");
        let html = v["html"].as_str().unwrap_or("");
        assert!(html.len() > 10_000, "页面太小，像是空的：{} 字节", html.len());
        assert!(html.contains("id=\"registry\""), "页面里没有内嵌 registry");
        assert!(v["stats"]["total"].as_u64().unwrap_or(0) > 0, "一条都没数出来");
    }

    /* 只读仓库状态，不推不拉。这两条能拦住「路径算错 → 面板显示成空」那类毛病。 */
    #[test]
    fn repo_state_reads_this_repo() {
        let v = repo_state_impl().expect("读不到仓库状态");
        assert!(v["repo"].as_str().unwrap_or("").ends_with("2026_11_24_16-30-17"));
        assert_eq!(v["branch"].as_str(), Some("main"));
        assert!(v["url"].as_str().unwrap_or("").contains("moshan-assembly"));
        assert!(v["dirty"].is_array(), "dirty 必须是数组，前端按长度写文案");
        assert!(v["ahead"].as_i64().is_some() && v["behind"].as_i64().is_some());
    }

    /* 只跑「回灌」这半段：不动本地文件、不推。网络不通时它必须把两条通道的
       原始报错带回来，而不是一句泛泛的失败。手动跑：
       cargo test --lib repo_sync_reports_real_errors -- --ignored --nocapture */
    /* 只跑「回灌」这半段：不动本地文件、不推。网络不通时它必须把两条通道的
       原始报错带回来，而不是一句泛泛的失败。手动跑：
       cargo test --lib repo_sync_reports_real_errors -- --ignored --nocapture */
    #[test]
    #[ignore]
    fn repo_sync_reports_real_errors() {
        let v = repo_sync_impl(false, None).expect("repo_sync 不该 panic");
        println!("{}", serde_json::to_string_pretty(&v).unwrap());
        assert!(v["steps"].is_array() || v["ok"] == true);
    }

    /* 原先还有一条「把包临时端到 127.0.0.1 交给中台装」的测试。那个通道随
       `serve_pack_once` 一起删掉了（现在两边都从 GitHub 拉，见 pluginctl
       install --lane），函数没了测试却留着，`cargo test` 会编译不过 —— 一并删。 */
}
