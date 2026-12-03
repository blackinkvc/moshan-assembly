import AppKit

final class RootContentView: NSView {
    var onDrop: ((URL) -> Void)?

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        registerForDraggedTypes([.fileURL])
    }

    required init?(coder: NSCoder) { fatalError() }

    override func draggingEntered(_ sender: NSDraggingInfo) -> NSDragOperation {
        .copy
    }

    override func performDragOperation(_ sender: NSDraggingInfo) -> Bool {
        guard let url = sender.draggingPasteboard.readObjects(forClasses: [NSURL.self],
                                                              options: nil)?.first as? URL
        else { return false }
        onDrop?(url)
        return true
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate {

    let atlas = Atlas()
    var controller: MainWindowController?
    var rulesSheet: RulesSheet?

    func applicationDidFinishLaunching(_ notification: Notification) {
        let c = MainWindowController(atlas: atlas)
        controller = c
        if let root = c.window?.contentView as? RootContentView {
            root.onDrop = { [weak self] url in self?.atlas.startScan(url) }
        }
        c.window?.makeKeyAndOrderFront(nil)
        buildMenu()
        installKeyMonitor()
        NSApp.activate(ignoringOtherApps: true)

        let args = CommandLine.arguments
        if let i = args.firstIndex(of: "--path"), i + 1 < args.count {
            atlas.startScan(URL(fileURLWithPath: args[i + 1]))
        } else if !args.contains("--shot"),
                  let last = atlas.lastFolder,
                  FileManager.default.fileExists(atPath: last) {
            // 重启后直接回到上次的目录：不动手就还是原来那一份，别把界面清成空状态
            if args.contains("--dump") { print("[restore] \(last)") }
            atlas.startScan(URL(fileURLWithPath: last))
        }
        if let i = args.firstIndex(of: "--shot"), i + 1 < args.count {
            let path = args[i + 1]
            DispatchQueue.main.asyncAfter(deadline: .now() + 2.6) { [weak self] in
                guard let self else { return }
                if let i = args.firstIndex(of: "--select"), i + 1 < args.count {
                    self.atlas.selected = args[i + 1]
                }
                if let i = args.firstIndex(of: "--local"), i + 1 < args.count {
                    self.atlas.localMode = args[i + 1] == "1"
                }
                if let pi = args.firstIndex(of: "--page"), pi + 1 < args.count,
                   let idx = Int(args[pi + 1]), idx < ViewKind.allCases.count {
                    self.atlas.view = ViewKind.allCases[idx]
                }
                DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) {
                    print("page=\(self.atlas.view.rawValue) files=\(self.atlas.stats.fileCount) scan=\(String(format: "%.2f", self.atlas.elapsed))s")
                    self.capture(to: path)
                    self.dumpLayout()
                    NSApp.terminate(nil)
                }
            }
        } else if args.contains("--rules") {
            DispatchQueue.main.asyncAfter(deadline: .now() + 3.0) { [weak self] in
                guard let self else { return }
                let s = RulesSheet(atlas: self.atlas)
                self.rulesSheet = s
                s.present(in: self.controller?.window)
            }
        } else if args.contains("--dump") {
            DispatchQueue.main.asyncAfter(deadline: .now() + 3.2) { [weak self] in
                if args.contains("--rules-test"), let a = self?.atlas {
                    print("[rules] default=\(a.violations.count) rules=\(a.rules.count) files=\(a.files.count) edges=\(a.edges.count)")
                    a.applyRules([])
                    print("[rules] off=\(a.violations.count)")
                    a.resetRules()
                    print("[rules] reset=\(a.violations.count)")
                }
                self?.dumpLayout()
                NSApp.terminate(nil)
            }
        }
    }

    private func capture(to path: String) {
        guard let win = controller?.window, let view = win.contentView,
              let rep = view.bitmapImageRepForCachingDisplay(in: view.bounds) else { return }
        // layer-backed 视图的绘制是异步提交的，直接 cacheDisplay 会抓到还没画完的那一帧（release 下尤其明显）
        win.displayIfNeeded()
        view.layoutSubtreeIfNeeded()
        view.displayIfNeeded()
        CATransaction.flush()
        view.cacheDisplay(in: view.bounds, to: rep)
        if let data = rep.representation(using: .png, properties: [:]) {
            try? data.write(to: URL(fileURLWithPath: path))
            print("shot:\(path) size=\(Int(view.bounds.width))x\(Int(view.bounds.height))")
        }
    }

    private func dumpLayout() {
        guard let root = controller?.window?.contentView else { return }
        func walk(_ v: NSView, _ depth: Int) {
            if depth > 5 { return }
            let pad = String(repeating: "  ", count: depth)
            print("\(pad)\(type(of: v)) \(Int(v.frame.minX)),\(Int(v.frame.minY)) \(Int(v.frame.width))x\(Int(v.frame.height))")
            for sub in v.subviews { walk(sub, depth + 1) }
        }
        walk(root, 0)
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    // MARK: 菜单

    private func buildMenu() {
        let main = NSMenu()

        let appItem = NSMenuItem()
        main.addItem(appItem)
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "关于 卷宗", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "隐藏 卷宗", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        appMenu.addItem(withTitle: "退出 卷宗", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appItem.submenu = appMenu

        let fileItem = NSMenuItem()
        main.addItem(fileItem)
        let fileMenu = NSMenu(title: "文件")
        add(fileMenu, "打开文件夹…", #selector(openFolder), "o")
        add(fileMenu, "重新扫描", #selector(rescan), "r")
        add(fileMenu, "拍一张快照", #selector(takeSnapshot), "s")
        add(fileMenu, "审计报告", #selector(showReport), "e")
        fileItem.submenu = fileMenu

        let editItem = NSMenuItem()
        main.addItem(editItem)
        let editMenu = NSMenu(title: "编辑")
        editMenu.addItem(withTitle: "撤销", action: Selector(("undo:")), keyEquivalent: "z")
        editMenu.addItem(withTitle: "重做", action: Selector(("redo:")), keyEquivalent: "Z")
        editMenu.addItem(.separator())
        editMenu.addItem(withTitle: "剪切", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: "拷贝", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "粘贴", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(withTitle: "全选", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editItem.submenu = editMenu

        let viewItem = NSMenuItem()
        main.addItem(viewItem)
        let viewMenu = NSMenu(title: "视图")
        for (i, v) in ViewKind.allCases.enumerated() {
            let item = NSMenuItem(title: v.label, action: #selector(gotoView(_:)), keyEquivalent: "\(i + 1)")
            item.target = self
            item.tag = i
            viewMenu.addItem(item)
        }
        viewMenu.addItem(.separator())
        let pal = NSMenuItem(title: "命令面板", action: #selector(showPalette), keyEquivalent: "k")
        pal.target = self
        viewMenu.addItem(pal)
        viewMenu.addItem(.separator())
        add(viewMenu, "编辑分层规则…", #selector(editRules), "")
        viewItem.submenu = viewMenu

        let winItem = NSMenuItem()
        main.addItem(winItem)
        let winMenu = NSMenu(title: "窗口")
        winMenu.addItem(withTitle: "最小化", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        winMenu.addItem(withTitle: "缩放", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
        winItem.submenu = winMenu

        NSApp.mainMenu = main
    }

    private func add(_ menu: NSMenu, _ title: String, _ action: Selector, _ key: String) {
        let item = NSMenuItem(title: title, action: action, keyEquivalent: key)
        item.target = self
        menu.addItem(item)
    }

    @objc private func openFolder() { atlas.pickFolder() }
    @objc private func rescan() {
        if let u = atlas.lastScanURL { atlas.startScan(u); return }
        guard !atlas.root.isEmpty else { return }
        atlas.startScan(URL(fileURLWithPath: atlas.root))
    }
    @objc private func editRules() {
        let s = RulesSheet(atlas: atlas)
        rulesSheet = s
        s.present(in: controller?.window)
    }
    @objc private func takeSnapshot() { atlas.addSnapshot() }
    @objc private func showReport() { atlas.view = .report }
    @objc private func showPalette() { PalettePanel.present(in: controller?.window, atlas: atlas) }

    @objc private func gotoView(_ sender: NSMenuItem) {
        let all = ViewKind.allCases
        guard sender.tag < all.count, !atlas.root.isEmpty else { return }
        atlas.view = all[sender.tag]
    }

    private func installKeyMonitor() {
        NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] e in
            guard e.modifierFlags.contains(.command),
                  e.charactersIgnoringModifiers?.lowercased() == "k" else { return e }
            self?.showPalette()
            return nil
        }
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
