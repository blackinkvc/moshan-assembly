import AppKit
import Combine
import UniformTypeIdentifiers

// MARK: - 页面基类

class PageView: NSView {
    unowned let atlas: Atlas
    init(atlas: Atlas) {
        self.atlas = atlas
        super.init(frame: .zero)
        translatesAutoresizingMaskIntoConstraints = false
    }
    required init?(coder: NSCoder) { fatalError() }
    func reload() {}
    func selectionChanged() {}
}

func makePage(_ kind: ViewKind, atlas: Atlas) -> PageView {
    switch kind {
    case .overview: return OverviewPage(atlas: atlas)
    case .tree: return TreePage(atlas: atlas)
    case .graph: return GraphPage(atlas: atlas)
    case .size: return SizePage(atlas: atlas)
    case .timeline: return TimelinePage(atlas: atlas)
    case .compare: return ComparePage(atlas: atlas)
    case .report: return ReportPage(atlas: atlas)
    }
}

// MARK: - 主窗口

final class MainWindowController: NSWindowController {

    let atlas: Atlas

    private var sidebar: SidebarView!
    private var topBar: TopBarView!
    private var contentHost: NSView!
    private var inspector: InspectorView!
    private var page: PageView?
    private var inspectorWidth: NSLayoutConstraint!

    private var lastView: ViewKind?
    private var lastFilter: String?
    private var lastSelected: String?
    private var lastVersion = -1
    private var bag = Set<AnyCancellable>()
    private var syncScheduled = false

    init(atlas: Atlas) {
        self.atlas = atlas
        let vis = NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1440, height: 900)
        let ww = min(1420, vis.width - 40)
        let wh = min(900, vis.height - 40)
        let w = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: ww, height: wh),
            styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
            backing: .buffered, defer: false)
        w.title = "卷宗 Folder Atlas"
        w.titlebarAppearsTransparent = true
        w.titleVisibility = .hidden
        w.backgroundColor = Theme.paper
        w.minSize = NSSize(width: min(1120, ww), height: min(700, wh))
        w.center()
        w.setFrameAutosaveName("FolderAtlasMain")
        w.contentView = RootContentView(frame: NSRect(x: 0, y: 0, width: ww, height: wh))
        super.init(window: w)
        build()
        observe()
        sync(force: true)
    }

    required init?(coder: NSCoder) { fatalError() }

    private func build() {
        guard let window, let root = window.contentView else { return }
        root.wantsLayer = true
        root.layer?.backgroundColor = Theme.paper.cgColor

        sidebar = SidebarView(atlas: atlas)
        topBar = TopBarView(atlas: atlas)
        inspector = InspectorView(atlas: atlas)
        contentHost = NSView()
        contentHost.translatesAutoresizingMaskIntoConstraints = false
        contentHost.wantsLayer = true
        contentHost.layer?.backgroundColor = Theme.paper.cgColor

        let sep1 = vhairline()
        let sep2 = hairline()

        root.addSubview(sidebar)
        root.addSubview(sep1)
        root.addSubview(topBar)
        root.addSubview(sep2)
        root.addSubview(contentHost)
        root.addSubview(inspector)

        inspectorWidth = inspector.widthAnchor.constraint(equalToConstant: 0)

        NSLayoutConstraint.activate([
            sidebar.leadingAnchor.constraint(equalTo: root.leadingAnchor),
            sidebar.topAnchor.constraint(equalTo: root.topAnchor),
            sidebar.bottomAnchor.constraint(equalTo: root.bottomAnchor),
            sidebar.widthAnchor.constraint(equalToConstant: 226),

            sep1.leadingAnchor.constraint(equalTo: sidebar.trailingAnchor),
            sep1.topAnchor.constraint(equalTo: root.topAnchor),
            sep1.bottomAnchor.constraint(equalTo: root.bottomAnchor),

            topBar.leadingAnchor.constraint(equalTo: sep1.trailingAnchor),
            topBar.trailingAnchor.constraint(equalTo: root.trailingAnchor),
            topBar.topAnchor.constraint(equalTo: root.topAnchor),
            topBar.heightAnchor.constraint(equalToConstant: 52),

            sep2.leadingAnchor.constraint(equalTo: sep1.trailingAnchor),
            sep2.trailingAnchor.constraint(equalTo: root.trailingAnchor),
            sep2.topAnchor.constraint(equalTo: topBar.bottomAnchor),

            contentHost.leadingAnchor.constraint(equalTo: sep1.trailingAnchor),
            contentHost.topAnchor.constraint(equalTo: sep2.bottomAnchor),
            contentHost.bottomAnchor.constraint(equalTo: root.bottomAnchor),
            contentHost.trailingAnchor.constraint(equalTo: inspector.leadingAnchor),

            inspector.topAnchor.constraint(equalTo: sep2.bottomAnchor),
            inspector.bottomAnchor.constraint(equalTo: root.bottomAnchor),
            inspector.trailingAnchor.constraint(equalTo: root.trailingAnchor),
            inspectorWidth,
        ])
    }

    private func observe() {
        atlas.objectWillChange
            .sink { [weak self] _ in
                guard let self, !self.syncScheduled else { return }
                self.syncScheduled = true
                DispatchQueue.main.async {
                    self.syncScheduled = false
                    self.sync()
                }
            }
            .store(in: &bag)
    }

    private func sync(force: Bool = false) {
        guard contentHost != nil else { return }

        let needPage = force
            || page == nil
            || lastView != atlas.view
            || lastFilter != atlas.filterPath
            || lastVersion != atlas.dataVersion
            || (atlas.root.isEmpty && !(page is EmptyPage))

        if needPage {
            page?.removeFromSuperview()
            if atlas.root.isEmpty {
                page = EmptyPage(atlas: atlas)
            } else {
                page = makePage(atlas.view, atlas: atlas)
            }
            if let p = page {
                contentHost.addSubview(p)
                NSLayoutConstraint.activate([
                    p.leadingAnchor.constraint(equalTo: contentHost.leadingAnchor),
                    p.trailingAnchor.constraint(equalTo: contentHost.trailingAnchor),
                    p.topAnchor.constraint(equalTo: contentHost.topAnchor),
                    p.bottomAnchor.constraint(equalTo: contentHost.bottomAnchor),
                ])
            }
            lastView = atlas.view
            lastFilter = atlas.filterPath
            lastVersion = atlas.dataVersion
            inspectorWidth.constant = 0
        }

        sidebar.refresh()
        topBar.refresh()
        inspector.refresh()
        inspector.isHidden = atlas.selected == nil
        inspectorWidth.constant = atlas.selected == nil ? 0 : 262

        if lastSelected != atlas.selected {
            lastSelected = atlas.selected
            page?.selectionChanged()
        }
    }

    @objc func openFolder() { atlas.pickFolder() }
}

// MARK: - 侧栏

/// NSMenuItem 只认 target/action，用一个小对象把闭包背进去（菜单项会持有它）
final class MenuAction: NSObject {
    var handler: (() -> Void)?
    @objc func fire() { handler?() }
}

final class SidebarView: NSView {

    private let atlas: Atlas
    private let sourceLabel = lbl("", size: 9.5, color: Theme.ink3, mono: true)
    private let projectStack = FillStack(2)
    private let recentStack = FillStack(2)
    private let navStack = FillStack(1)
    private var navButtons: [ViewKind: FlatButton] = [:]
    private let statFiles = lbl("", size: 10, weight: .medium, color: Theme.ink2, mono: true)
    private let statDirs = lbl("", size: 10, weight: .medium, color: Theme.ink2, mono: true)
    private let statSize = lbl("", size: 10, weight: .medium, color: Theme.ink2, mono: true)
    private let statEdges = lbl("", size: 10, weight: .medium, color: Theme.ink2, mono: true)
    private let openBtn = FlatButton("打开文件夹", icon: "folder")

    init(atlas: Atlas) {
        self.atlas = atlas
        super.init(frame: .zero)
        translatesAutoresizingMaskIntoConstraints = false
        wantsLayer = true
        layer?.backgroundColor = Theme.paper.blended(withFraction: 0.5, of: .white)?.cgColor

        let title = lbl("卷宗", size: 15, weight: .semibold)
        let head = vstack([title, sourceLabel], spacing: 2)
        let headWrap = NSView()
        headWrap.translatesAutoresizingMaskIntoConstraints = false
        headWrap.addSubview(head)
        NSLayoutConstraint.activate([
            head.leadingAnchor.constraint(equalTo: headWrap.leadingAnchor, constant: 14),
            head.trailingAnchor.constraint(equalTo: headWrap.trailingAnchor, constant: -14),
            head.topAnchor.constraint(equalTo: headWrap.topAnchor, constant: 14),
            head.bottomAnchor.constraint(equalTo: headWrap.bottomAnchor, constant: -10),
        ])

        let projHead = NSView()
        projHead.translatesAutoresizingMaskIntoConstraints = false
        let projTitle = lbl("项目", size: 10, weight: .semibold, color: Theme.ink3)
        let addBtn = FlatButton("", icon: "plus", size: 10) { [weak self] in self?.addProject() }
        addBtn.translatesAutoresizingMaskIntoConstraints = false
        projHead.addSubview(projTitle); projHead.addSubview(addBtn)
        projTitle.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            projTitle.leadingAnchor.constraint(equalTo: projHead.leadingAnchor),
            projTitle.centerYAnchor.constraint(equalTo: projHead.centerYAnchor),
            addBtn.trailingAnchor.constraint(equalTo: projHead.trailingAnchor),
            addBtn.centerYAnchor.constraint(equalTo: projHead.centerYAnchor),
            projHead.heightAnchor.constraint(equalToConstant: 20),
        ])

        let recentHead = lbl("最近打开", size: 10, weight: .semibold, color: Theme.ink3)
        let bodyStack = vstack([projHead, projectStack, recentHead, recentStack, hairline(),
                                lbl("视图", size: 10, weight: .semibold, color: Theme.ink3), navStack],
                               spacing: 6, align: .width)
        bodyStack.setCustomSpacing(10, after: projectStack)
        bodyStack.setCustomSpacing(10, after: recentStack)
        bodyStack.setCustomSpacing(8, after: bodyStack.arrangedSubviews[4])
        let doc = FlippedView()
        let bodyPad = padded(bodyStack, 0, 8, 10, 8)
        doc.addSubview(bodyPad)
        NSLayoutConstraint.activate([
            bodyPad.leadingAnchor.constraint(equalTo: doc.leadingAnchor),
            bodyPad.trailingAnchor.constraint(equalTo: doc.trailingAnchor),
            bodyPad.topAnchor.constraint(equalTo: doc.topAnchor),
            bodyPad.bottomAnchor.constraint(equalTo: doc.bottomAnchor),
        ])
        let scroll = scrollWrap(doc)

        for v in ViewKind.allCases {
            let b = FlatButton(v.label, icon: nil, size: 11.5) { [weak self] in
                guard let self, !self.atlas.root.isEmpty else { return }
                self.atlas.view = v
            }
            b.alignment = .left
            navButtons[v] = b
            navStack.addArrangedSubview(b)
            b.widthAnchor.constraint(equalTo: navStack.widthAnchor).isActive = true
        }

        let footer = NSView()
        footer.translatesAutoresizingMaskIntoConstraints = false
        let g1 = hstack([lbl("文件", size: 9, color: Theme.ink3), spacer(), statFiles], spacing: 4)
        let g2 = hstack([lbl("目录", size: 9, color: Theme.ink3), spacer(), statDirs], spacing: 4)
        let g3 = hstack([lbl("体积", size: 9, color: Theme.ink3), spacer(), statSize], spacing: 4)
        let g4 = hstack([lbl("引用", size: 9, color: Theme.ink3), spacer(), statEdges], spacing: 4)
        openBtn.onClick = { [weak self] in self?.atlas.pickFolder() }
        let footStack = vstack([g1, g2, g3, g4, openBtn], spacing: 4, align: .width)
        footStack.translatesAutoresizingMaskIntoConstraints = false
        footer.addSubview(footStack)
        NSLayoutConstraint.activate([
            footStack.leadingAnchor.constraint(equalTo: footer.leadingAnchor, constant: 10),
            footStack.trailingAnchor.constraint(equalTo: footer.trailingAnchor, constant: -10),
            footStack.topAnchor.constraint(equalTo: footer.topAnchor, constant: 8),
            footStack.bottomAnchor.constraint(equalTo: footer.bottomAnchor, constant: -10),
        ])

        let sep = vhairline()
        // 顶部 head 占位（给红绿灯留空间）
        let topPad = NSView()
        topPad.translatesAutoresizingMaskIntoConstraints = false
        topPad.heightAnchor.constraint(equalToConstant: 26).isActive = true

        let stack = vstack([topPad, headWrap, scroll, hairline(), footer], spacing: 0, align: .width)
        addSubview(stack)
        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo: leadingAnchor),
            stack.trailingAnchor.constraint(equalTo: trailingAnchor),
            stack.topAnchor.constraint(equalTo: topAnchor),
            stack.bottomAnchor.constraint(equalTo: bottomAnchor),
        ])
        _ = sep
    }

    required init?(coder: NSCoder) { fatalError() }

    func refresh() {
        sourceLabel.stringValue = atlas.sourceName.isEmpty ? "Folder Atlas · 本地" : atlas.sourceName
        statFiles.stringValue = Fmt.num(atlas.stats.fileCount)
        statDirs.stringValue = Fmt.num(atlas.stats.dirCount)
        statSize.stringValue = Fmt.size(atlas.stats.totalBytes)
        statEdges.stringValue = Fmt.num(atlas.stats.extracted)
        openBtn.attributedTitle = NSAttributedString(string: atlas.root.isEmpty ? "打开文件夹" : "换一个文件夹", attributes: [
            .font: Theme.sans(11, .medium), .foregroundColor: Theme.ink,
        ])

        for v in ViewKind.allCases {
            let b = navButtons[v]!
            b.active = atlas.view == v && !atlas.root.isEmpty
            var title = v.label
            if v == .graph, !atlas.sccs.isEmpty { title += "  \(atlas.sccs.count)" }
            if v == .report, !atlas.violations.isEmpty { title += "  \(atlas.violations.count)" }
            b.attributedTitle = NSAttributedString(string: title, attributes: [
                .font: Theme.sans(11.5, b.active ? .semibold : .regular),
                .foregroundColor: atlas.root.isEmpty ? Theme.ink3 : Theme.ink,
            ])
        }

        rebuildProjects()
        rebuildRecent()
    }

    private func rebuildProjects() {
        for v in projectStack.arrangedSubviews { projectStack.removeArrangedSubview(v); v.removeFromSuperview() }
        if atlas.projects.isEmpty {
            let hint = lbl("把目录记成项目卡", size: 10, color: Theme.ink3)
            hint.toolTip = "在项目卡里把一组文件绑成工作单元，点一下所有视图按它收窄"
            projectStack.addArrangedSubview(hint)
            hint.widthAnchor.constraint(equalTo: projectStack.widthAnchor).isActive = true
            return
        }
        for p in atlas.projects {
            let row = HoverRow()
            row.highlightColor = Theme.amber.withAlphaComponent(0.08)
            row.active = atlas.filterPath == p.path
            let dot = Dot(color: row.active ? Theme.amber : Theme.line, size: 5)
            let name = lbl(p.name, size: 11, weight: .medium)
            let pct = lbl("\(Int(p.progress * 100))%", size: 8.5, color: Theme.ink3, mono: true)
            let line1 = hstack([dot, name, spacer(), pct], spacing: 5)
            let path = lbl(p.path.isEmpty ? "（整个目录）" : p.path, size: 9, color: Theme.ink3, mono: true)
            let bar = BarView(height: 2.5)
            bar.ratio = p.progress
            bar.color = row.active ? Theme.amber : Theme.line
            let inner = vstack([line1, path, bar], spacing: 3, align: .width)
            inner.translatesAutoresizingMaskIntoConstraints = false
            row.addSubview(inner)
            NSLayoutConstraint.activate([
                inner.leadingAnchor.constraint(equalTo: row.leadingAnchor, constant: 7),
                inner.trailingAnchor.constraint(equalTo: row.trailingAnchor, constant: -7),
                inner.topAnchor.constraint(equalTo: row.topAnchor, constant: 5),
                inner.bottomAnchor.constraint(equalTo: row.bottomAnchor, constant: -5),
            ])
            row.onClick = { [weak self] in
                guard let self else { return }
                if self.atlas.filterPath == p.path {
                    self.atlas.setProject(nil)
                } else if !self.atlas.root.isEmpty {
                    self.atlas.setProject(p)
                }
            }
            projectStack.addArrangedSubview(row)
            row.widthAnchor.constraint(equalTo: projectStack.widthAnchor).isActive = true
        }
    }

    private func rebuildRecent() {
        for v in recentStack.arrangedSubviews {
            recentStack.removeArrangedSubview(v)
            v.removeFromSuperview()
        }
        if atlas.recent.isEmpty {
            let hint = lbl("拖进来的目录会留在这", size: 10, color: Theme.ink3)
            hint.toolTip = "拖入或打开过的目录都会记在这里，重启也不清空"
            recentStack.addArrangedSubview(hint)
            hint.widthAnchor.constraint(equalTo: recentStack.widthAnchor).isActive = true
            return
        }
        for r in atlas.recent.prefix(6) {
            let row = HoverRow()
            row.active = atlas.lastScanURL?.path == r.path
            let dot = Dot(color: row.active ? Theme.teal : Theme.line, size: 5)
            let name = lbl(r.name, size: 10.5, color: row.active ? Theme.ink : Theme.ink2)
            name.lineBreakMode = .byTruncatingTail
            name.toolTip = r.path
            let meta = lbl("\(Fmt.num(r.files)) 文件 · \(Fmt.ago(r.date))", size: 8.5, color: Theme.ink3, mono: true)
            // 时间这行短且必须可读，宁可让名字截断
            meta.setContentCompressionResistancePriority(.required, for: .horizontal)
            let text = vstack([name, meta], spacing: 0, align: .width)
            let line = hstack([dot, text, spacer()], spacing: 6)
            line.translatesAutoresizingMaskIntoConstraints = false
            row.addSubview(line)
            NSLayoutConstraint.activate([
                line.leadingAnchor.constraint(equalTo: row.leadingAnchor, constant: 6),
                line.trailingAnchor.constraint(equalTo: row.trailingAnchor, constant: -5),
                line.topAnchor.constraint(equalTo: row.topAnchor, constant: 2),
                line.bottomAnchor.constraint(equalTo: row.bottomAnchor, constant: -2),
            ])
            row.onClick = { [weak self] in
                guard let self, self.atlas.lastScanURL?.path != r.path else { return }
                self.atlas.startScan(URL(fileURLWithPath: r.path))
            }
            // 侧栏太窄，删除放右键菜单里，别跟时间行抢宽度
            row.toolTip = "点击打开 · 右键可移除"
            let menu = NSMenu()
            let reveal = MenuAction()
            reveal.handler = { NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: r.path)]) }
            let mi1 = NSMenuItem(title: "在访达中显示", action: #selector(MenuAction.fire), keyEquivalent: "")
            mi1.target = reveal
            mi1.representedObject = reveal
            menu.addItem(mi1)
            let remove = MenuAction()
            remove.handler = { [weak self] in self?.atlas.removeRecent(r.path) }
            let mi2 = NSMenuItem(title: "从「最近打开」移除", action: #selector(MenuAction.fire), keyEquivalent: "")
            mi2.target = remove
            mi2.representedObject = remove
            menu.addItem(mi2)
            row.menu = menu
            recentStack.addArrangedSubview(row)
            row.widthAnchor.constraint(equalTo: recentStack.widthAnchor).isActive = true
        }
    }

    private func addProject() {
        guard !atlas.root.isEmpty else { return }
        ProjectSheet.present(in: window, atlas: atlas)
    }
}

// MARK: - 顶栏

final class TopBarView: NSView {
    private let atlas: Atlas
    private let title = lbl("", size: 12.5, weight: .semibold)
    private let subtitle = lbl("", size: 9.5, color: Theme.ink3, mono: true)
    private let focusChip = NSStackView()
    private let truncTag = NSTextField(labelWithString: "已截断")

    init(atlas: Atlas) {
        self.atlas = atlas
        super.init(frame: .zero)
        translatesAutoresizingMaskIntoConstraints = false
        wantsLayer = true
        layer?.backgroundColor = Theme.paper.blended(withFraction: 0.5, of: .white)?.cgColor

        let left = vstack([title, subtitle], spacing: 1)

        focusChip.orientation = .horizontal
        focusChip.spacing = 4
        focusChip.alignment = .centerY
        focusChip.isHidden = true

        truncTag.font = Theme.mono(8.5, .medium)
        truncTag.textColor = Theme.red
        truncTag.isHidden = true

        let snap = FlatButton("快照", icon: "camera") { [weak self] in self?.atlas.addSnapshot() }
        let pal = FlatButton("命令", icon: "command") { PalettePanel.present(in: nil, atlas: atlas) }

        let right = hstack([focusChip, truncTag, spacer(), snap, pal], spacing: 6)
        right.setHuggingPriority(.defaultLow, for: .horizontal)

        let stack = hstack([left, spacer(), right], spacing: 10)
        addSubview(stack)
        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 14),
            stack.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -14),
            stack.topAnchor.constraint(equalTo: topAnchor, constant: 8),
            stack.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -8),
        ])
    }

    required init?(coder: NSCoder) { fatalError() }

    func refresh() {
        title.stringValue = atlas.root.isEmpty ? "还没有打开目录" : atlas.view.label
        subtitle.stringValue = atlas.root.isEmpty
            ? "拖入文件夹，或按 ⌘O"
            : "\(atlas.root) · \(Fmt.num(atlas.stats.fileCount)) 文件 · \(Fmt.size(atlas.stats.totalBytes))"
        truncTag.isHidden = !atlas.truncated

        for v in focusChip.arrangedSubviews { focusChip.removeArrangedSubview(v); v.removeFromSuperview() }
        if let f = atlas.filterPath {
            focusChip.isHidden = false
            focusChip.addArrangedSubview(badge("聚焦", color: Theme.amber))
            let t = lbl(f, size: 9.5, color: Theme.ink2, mono: true)
            t.lineBreakMode = .byTruncatingHead
            focusChip.addArrangedSubview(t)
            let x = FlatButton("", icon: "xmark", size: 8) { [weak self] in self?.atlas.setProject(nil) }
            focusChip.addArrangedSubview(x)
        } else {
            focusChip.isHidden = true
        }
    }
}

// MARK: - 检视器

final class InspectorView: NSView {
    private let atlas: Atlas
    private let scrollDoc = FlippedView()
    private let scroll: NSScrollView
    private let title = lbl("检视", size: 11, weight: .semibold, color: Theme.ink2)
    private let body = FillStack(8)

    init(atlas: Atlas) {
        self.atlas = atlas
        scroll = scrollWrap(scrollDoc)
        super.init(frame: .zero)
        translatesAutoresizingMaskIntoConstraints = false
        wantsLayer = true
        layer?.backgroundColor = Theme.panel.cgColor

        let close = FlatButton("", icon: "xmark", size: 9) { [weak self] in self?.atlas.selected = nil }
        let head = NSView()
        head.translatesAutoresizingMaskIntoConstraints = false
        head.addSubview(title); head.addSubview(close)
        title.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            title.leadingAnchor.constraint(equalTo: head.leadingAnchor, constant: 12),
            title.centerYAnchor.constraint(equalTo: head.centerYAnchor),
            close.trailingAnchor.constraint(equalTo: head.trailingAnchor, constant: -8),
            close.centerYAnchor.constraint(equalTo: head.centerYAnchor),
            head.heightAnchor.constraint(equalToConstant: 34),
        ])

        let bodyPad = padded(body, 10, 12, 14, 12)
        scrollDoc.addSubview(bodyPad)
        NSLayoutConstraint.activate([
            bodyPad.leadingAnchor.constraint(equalTo: scrollDoc.leadingAnchor),
            bodyPad.trailingAnchor.constraint(equalTo: scrollDoc.trailingAnchor),
            bodyPad.topAnchor.constraint(equalTo: scrollDoc.topAnchor),
            bodyPad.bottomAnchor.constraint(equalTo: scrollDoc.bottomAnchor),
        ])

        let stack = vstack([head, hairline(), scroll], spacing: 0, align: .width)
        addSubview(stack)
        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo: leadingAnchor),
            stack.trailingAnchor.constraint(equalTo: trailingAnchor),
            stack.topAnchor.constraint(equalTo: topAnchor),
            stack.bottomAnchor.constraint(equalTo: bottomAnchor),
        ])
    }

    required init?(coder: NSCoder) { fatalError() }

    func refresh() {
        for v in body.arrangedSubviews { body.removeArrangedSubview(v); v.removeFromSuperview() }
        guard let n = atlas.node(atlas.selected) else { return }

        let name = lblWrap(n.name, size: 12, color: Theme.ink)
        name.font = Theme.sans(12, .semibold)
        body.addArrangedSubview(name)
        let path = lbl(n.path, size: 9, color: Theme.ink3, mono: true)
        path.maximumNumberOfLines = 3
        path.lineBreakMode = .byTruncatingMiddle
        body.addArrangedSubview(path)

        // 操作行：复制路径 / 在图里定位 / 记为项目
        let acts = NSStackView()
        acts.orientation = .horizontal
        acts.spacing = 5
        let copyBtn = FlatButton("复制路径", icon: "doc.on.doc", size: 9) { [weak self] in
            guard let self else { return }
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(n.path, forType: .string)
            self.flash("已复制 \(P.base(n.path))")
        }
        let locateBtn = FlatButton("在图里", icon: "point.3.connected.trianglepath.dotted", size: 9) { [weak self] in
            guard let self else { return }
            self.atlas.view = .graph
        }
        acts.addArrangedSubview(copyBtn)
        acts.addArrangedSubview(locateBtn)
        if n.isDir {
            let projBtn = FlatButton("记为项目", icon: "square.stack", size: 9) { [weak self] in
                guard let self else { return }
                ProjectSheet.present(in: self.window, atlas: self.atlas, defaultPath: n.path)
            }
            acts.addArrangedSubview(projBtn)
        }
        body.addArrangedSubview(acts)

        let tags = NSStackView()
        tags.orientation = .horizontal
        tags.spacing = 4
        tags.addArrangedSubview(badge(n.isDir ? "目录" : "文件", color: n.isDir ? Theme.amber : n.kind.color))
        if !n.ext.isEmpty { tags.addArrangedSubview(badge(n.ext, color: ExtColor.of(n))) }
        if atlas.isInCycle(n.path) { tags.addArrangedSubview(badge("循环", color: Theme.red)) }
        if (atlas.deg[n.path] ?? 0) == 0 && n.kind == .code { tags.addArrangedSubview(badge("孤立", color: Theme.grey)) }
        body.addArrangedSubview(tags)

        let kv = FillStack(2)
        func row(_ k: String, _ v: String) {
            let l = lbl(k, size: 10, color: Theme.ink3)
            l.widthAnchor.constraint(equalToConstant: 42).isActive = true
            let r = lbl(v, size: 10, color: Theme.ink2, mono: true)
            let h = hstack([l, r], spacing: 6)
            kv.addArrangedSubview(h)
        }
        row("体积", Fmt.size(n.size))
        if n.isDir { row("文件数", "\(n.count)") }
        row("修改", Fmt.date(n.mtime))
        if let c = atlas.churn[n.path] {
            row("改动", "\(c.commits) 次")
            row("增删", "+\(c.insertions) / −\(c.deletions)")
        }
        row("深度", "\(n.depth)")
        row("出向", "\(atlas.outNb[n.path]?.count ?? 0)")
        row("入向", "\(atlas.inNb[n.path]?.count ?? 0)")
        if let c = atlas.communities[n.path] {
            row("社区", "#\(c) " + (atlas.commList.first { $0.id == c }?.dominantDir ?? ""))
        }
        body.addArrangedSubview(kv)

        let outs = Array(atlas.outNb[n.path] ?? []).prefix(8)
        if !outs.isEmpty {
            body.addArrangedSubview(lbl("引用出去", size: 10, weight: .semibold, color: Theme.ink3))
            for p in outs {
                body.addArrangedSubview(linkRow(p, "→"))
            }
        }
        let ins = Array(atlas.inNb[n.path] ?? []).prefix(8)
        if !ins.isEmpty {
            body.addArrangedSubview(lbl("被引用", size: 10, weight: .semibold, color: Theme.ink3))
            for p in ins {
                body.addArrangedSubview(linkRow(p, "←"))
            }
        }
    }

    private var flashTimer: Timer?

    private func flash(_ msg: String) {
        flashTimer?.invalidate()
        title.stringValue = msg
        let t = Timer(timeInterval: 1.6, repeats: false) { [weak self] _ in
            self?.title.stringValue = "检视"
        }
        RunLoop.main.add(t, forMode: .common)
        flashTimer = t
    }

    private func linkRow(_ p: String, _ arrow: String) -> NSView {
        let row = HoverRow()
        let a = lbl(arrow, size: 9, color: Theme.ink3, mono: true)
        let t = lbl(P.base(p), size: 9.5, color: Theme.ink2, mono: true)
        let h = hstack([a, t, spacer()], spacing: 4)
        h.translatesAutoresizingMaskIntoConstraints = false
        row.addSubview(h)
        NSLayoutConstraint.activate([
            h.leadingAnchor.constraint(equalTo: row.leadingAnchor, constant: 6),
            h.trailingAnchor.constraint(equalTo: row.trailingAnchor, constant: -6),
            h.topAnchor.constraint(equalTo: row.topAnchor, constant: 2),
            h.bottomAnchor.constraint(equalTo: row.bottomAnchor, constant: -2),
        ])
        row.onClick = { [weak self] in self?.atlas.selected = p }
        return row
    }
}

// MARK: - 空状态页

final class EmptyPage: PageView {
    override init(atlas: Atlas) {
        super.init(atlas: atlas)
        wantsLayer = true
        layer?.backgroundColor = Theme.paper.cgColor

        let icon = NSImageView()
        icon.image = NSImage(systemSymbolName: "square.grid.3x3.topleft.filled", accessibilityDescription: nil)
        icon.contentTintColor = Theme.ink3
        icon.symbolConfiguration = NSImage.SymbolConfiguration(pointSize: 32, weight: .light)

        let t = lbl("把文件夹拖进来", size: 15, weight: .medium)
        let s = lbl("本地解析，不上传、不联网。生成目录树、依赖图、体量地图与审计报告。", size: 11, color: Theme.ink3)
        let open = FlatButton("选择文件夹") { [weak self] in self?.atlas.pickFolder() }
        open.wantsLayer = true
        open.layer?.backgroundColor = Theme.ink.cgColor
        open.layer?.cornerRadius = 6
        open.attributedTitle = NSAttributedString(string: "选择文件夹", attributes: [
            .font: Theme.sans(12, .medium), .foregroundColor: Theme.paper,
        ])
        open.heightAnchor.constraint(equalToConstant: 26).isActive = true

        var arr: [NSView] = [icon, t, s, open]
        if !atlas.recent.isEmpty {
            let list = FillStack(2)
            for r in atlas.recent.prefix(4) {
                let row = HoverRow()
                let name = lbl(r.name, size: 11, color: Theme.ink)
                name.lineBreakMode = .byTruncatingMiddle
                let meta = lbl("\(Fmt.num(r.files)) 文件 · \(Fmt.ago(r.date))", size: 9, color: Theme.ink3, mono: true)
                let line = hstack([name, spacer(), meta], spacing: 8)
                line.translatesAutoresizingMaskIntoConstraints = false
                row.addSubview(line)
                NSLayoutConstraint.activate([
                    line.leadingAnchor.constraint(equalTo: row.leadingAnchor, constant: 9),
                    line.trailingAnchor.constraint(equalTo: row.trailingAnchor, constant: -9),
                    line.topAnchor.constraint(equalTo: row.topAnchor, constant: 4),
                    line.bottomAnchor.constraint(equalTo: row.bottomAnchor, constant: -4),
                ])
                row.onClick = { [weak self] in self?.atlas.startScan(URL(fileURLWithPath: r.path)) }
                list.addArrangedSubview(row)
                row.widthAnchor.constraint(equalTo: list.widthAnchor).isActive = true
            }
            let card = CardView(title: "最近打开", trailing: "\(atlas.recent.count) 条", content: list)
            card.translatesAutoresizingMaskIntoConstraints = false
            card.widthAnchor.constraint(equalToConstant: 392).isActive = true
            arr.append(card)
        } else if let last = atlas.lastFolder {
            let again = FlatButton("再次打开 \(P.base(last))") { [weak self] in
                self?.atlas.startScan(URL(fileURLWithPath: last))
            }
            arr.append(again)
        }
        let stack = vstack(arr, spacing: 10, align: .centerX)
        addSubview(stack)
        if ProcessInfo.processInfo.arguments.contains("--dump") {
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.2) { [weak self] in
                guard let self else { return }
                for v in self.subviews {
                    print("[empty] \(type(of: v)) \(Int(v.frame.minX)),\(Int(v.frame.minY)) \(Int(v.frame.width))x\(Int(v.frame.height))")
                    for c in v.subviews.prefix(8) {
                        print("   - \(type(of: c)) \(Int(c.frame.minX)),\(Int(c.frame.minY)) \(Int(c.frame.width))x\(Int(c.frame.height)) hidden=\(c.isHidden)")
                    }
                }
            }
        }
        NSLayoutConstraint.activate([
            stack.centerXAnchor.constraint(equalTo: centerXAnchor),
            stack.centerYAnchor.constraint(equalTo: centerYAnchor, constant: -20),
            stack.widthAnchor.constraint(lessThanOrEqualToConstant: 460),
        ])

        let hint = lbl("⌘O 打开 · ⌘K 命令 · 拖入文件夹会记进「最近打开」", size: 9.5, color: Theme.ink3, mono: true)
        addSubview(hint)
        hint.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            hint.centerXAnchor.constraint(equalTo: centerXAnchor),
            hint.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -18),
        ])
    }

    required init?(coder: NSCoder) { fatalError() }
}

// MARK: - 载入流程

extension Atlas {
    func pickFolder() {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.allowsMultipleSelection = false
        panel.prompt = "扫描"
        panel.message = "选择一个目录，本地解析结构与引用"
        if panel.runModal() == .OK, let url = panel.url {
            startScan(url)
        }
    }

    func startScan(_ url: URL) {
        guard !isScanning else { return }
        isScanning = true
        lastScanURL = url
        scanNote = "正在读取目录…"
        let progress: (Int, String) -> Void = { [weak self] n, p in
            DispatchQueue.main.async {
                guard let self, self.isScanning else { return }
                self.scanNote = "\(Fmt.num(n)) 个文件 · \(p)"
            }
        }
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            let r = Scanner.scan(url: url, progress: progress)
            DispatchQueue.main.async {
                guard let self else { return }
                self.load(r, sourceName: url.lastPathComponent)
                self.isScanning = false
                self.scanNote = ""
                self.rememberFolder(url.path)
                // 截图自检时不要把测试目录写进用户的「最近打开」
                if !ProcessInfo.processInfo.arguments.contains("--shot") {
                    self.recordRecent(path: url.path, name: url.lastPathComponent,
                                      files: r.nodes.lazy.filter { !$0.isDir }.count)
                }
                self.dataVersion += 1
                // git 改动热度是附加信息：后台跑，跑不出来就当没有
                self.loadChurn(url: url)
            }
        }
    }
}

// MARK: - 新建项目卡

enum ProjectSheet {
    static func present(in window: NSWindow?, atlas: Atlas, defaultPath: String? = nil) {
        let nameField = NSTextField(string: "")
        nameField.placeholderString = "例如 结算模块"
        let pathField = NSTextField(string: defaultPath ?? atlas.filterPath ?? "")
        pathField.placeholderString = "例如 services/billing"
        let noteField = NSTextField(string: "")
        noteField.placeholderString = "可选"

        let stack = vstack([
            lbl("名称", size: 10, color: Theme.ink3), nameField,
            lbl("目录（相对根）", size: 10, color: Theme.ink3), pathField,
            lbl("备注", size: 10, color: Theme.ink3), noteField,
        ], spacing: 4, align: .width)
        stack.edgeInsets = NSEdgeInsets(top: 8, left: 0, bottom: 0, right: 0)
        stack.frame = NSRect(x: 0, y: 0, width: 300, height: 150)
        for f in [nameField, pathField, noteField] {
            f.widthAnchor.constraint(equalToConstant: 300).isActive = true
        }

        let alert = NSAlert()
        alert.messageText = "新建项目卡"
        alert.informativeText = "项目卡把一组文件绑成一个工作单元，点击后所有视图按它收窄。"
        alert.accessoryView = stack
        alert.addButton(withTitle: "保存")
        alert.addButton(withTitle: "取消")

        let handler: (NSApplication.ModalResponse) -> Void = { resp in
            guard resp == .alertFirstButtonReturn else { return }
            let p = Project(name: nameField.stringValue.isEmpty ? "未命名" : nameField.stringValue,
                            path: pathField.stringValue,
                            status: "进行中",
                            progress: 0.4,
                            tags: [],
                            note: noteField.stringValue)
            atlas.projects.append(p)
            atlas.saveProjects()
        }
        if let window {
            alert.beginSheetModal(for: window, completionHandler: handler)
        } else {
            handler(alert.runModal())
        }
    }
}
