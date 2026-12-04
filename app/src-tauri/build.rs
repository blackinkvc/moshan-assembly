fn main() {
    // 前端资源是编译时嵌进二进制的（tauri 的 generate_context! 读 frontendDist）。
    // 不写这一行，改完 app/ui/ 直接 cargo build 会「什么都没变」——Rust 源码没动，
    // cargo 认为不用重编，装出来的还是旧界面。这个坑很隐蔽：人只会觉得「改了怎么没生效」。
    println!("cargo:rerun-if-changed=../ui");
    tauri_build::build()
}
