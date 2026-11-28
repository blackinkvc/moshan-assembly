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

#[tauri::command]
fn maker_html(refresh: bool) -> Result<serde_json::Value, String> {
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

fn moshan_token() -> Option<String> {
    let home = std::env::var("HOME").ok()?;
    let p = PathBuf::from(home).join("Library/Application Support/Moshan/config.json");
    let v: serde_json::Value = serde_json::from_str(&fs::read_to_string(p).ok()?).ok()?;
    v.get("token").and_then(|x| x.as_str()).map(|s| s.to_string())
}

/// 推送：把一条现成的入口推到墨山中台侧栏（走中台自己的 /api/apps/add）。
///
/// 为什么不是「把整份方案推过去」：中台那个接口收的是一条启动器文本
/// （路径或网址），它只负责让侧栏多一个能点的东西；「按方案装」还没这个口子。
/// 推一条、能点开，是现在真的能成立的语义。
#[tauri::command]
fn maker_push(name: String, url: String) -> Result<serde_json::Value, String> {
    let tok = moshan_token().ok_or("找不到墨山的 token（Application Support/Moshan/config.json）")?;
    let body = json!({ "text": url, "name": name }).to_string();
    let hdr = format!("x-token: {tok}");
    let out = Command::new("curl")
        .args([
            "-s", "-m", "8", "-X", "POST",
            "-H", &hdr,
            "-H", "content-type: application/json",
            "-d", &body,
            "http://127.0.0.1:8325/api/apps/add",
        ])
        .output()
        .map_err(|e| format!("调不动 curl：{e}"))?;
    let txt = String::from_utf8_lossy(&out.stdout).to_string();
    Ok(serde_json::from_str(&txt).unwrap_or(json!({ "ok": false, "error": txt })))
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
            save_file,
            maker_html,
            maker_push
        ])
        .run(tauri::generate_context!())
        .expect("墨山装配台启动失败");
}

/* 壳里唯一能测的东西：模块制作那两步（取页面、数条目）不依赖窗口，
   所以可以在 cargo test 里真跑一遍。推送要联网、要凭据，不在测试里碰。 */
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maker_page_is_readable() {
        let v = maker_html(false).expect("读不到 modules 页");
        let html = v["html"].as_str().unwrap_or("");
        assert!(html.len() > 10_000, "页面太小，像是空的：{} 字节", html.len());
        assert!(html.contains("id=\"registry\""), "页面里没有内嵌 registry");
        assert!(v["stats"]["total"].as_u64().unwrap_or(0) > 0, "一条都没数出来");
    }
}
