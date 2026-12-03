// swift-tools-version:6.0
import PackageDescription

// 卷宗 · Folder Atlas
// 纯 Swift 原生、零第三方依赖、无需 Xcode（Command Line Tools 即可构建）。
// 刻意不引入 SwiftPM 依赖、不引入 Rust/Electron/WebView，产物是一个可执行文件。
let package = Package(
    name: "FolderAtlas",
    platforms: [.macOS(.v14)],
    products: [
        .executable(name: "FolderAtlas", targets: ["FolderAtlas"])
    ],
    targets: [
        .executableTarget(
            name: "FolderAtlas",
            path: "Sources/FolderAtlas",
            swiftSettings: [.swiftLanguageMode(.v5)]
        )
    ]
)
