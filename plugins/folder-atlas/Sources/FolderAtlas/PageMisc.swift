import AppKit
import UniformTypeIdentifiers

// MARK: - 时间线

final class TimelineChart: NSView {
    var data: [(String, Int, Int)] = [] { didSet { needsDisplay = true } }

    override var isFlipped: Bool { true }

    init() {
        super.init(frame: .zero)
        translatesAutoresizingMaskIntoConstraints = false
        wantsLayer = true
        layer?.backgroundColor = Theme.paper.cgColor
    }

    required init?(coder: NSCoder) { fatalError() }

    override func draw(_ dirtyRect: NSRect) {
        Theme.paper.setFill(); bounds.fill()
        guard !data.isEmpty else {
            NSAttributedString(string: "没有可用的修改时间", attributes: [
                .font: Theme.sans(11), .foregroundColor: Theme.ink3,
            ]).draw(at: NSPoint(x: 8, y: 8))
            return
        }
        let baseY = bounds.height - 22
        let chartH = max(20, bounds.height - 42)
        // 基准线
        for frac in [0.0, 0.5, 1.0] {
            let p = NSBezierPath()
            let y = baseY - chartH * frac
            p.move(to: NSPoint(x: 0, y: y))
            p.line(to: NSPoint(x: bounds.width, y: y))
            Theme.lineSoft.setStroke()
            p.lineWidth = 0.8
            p.stroke()
        }
        let n = max(1, data.count)
        let slot = bounds.width / CGFloat(n)
        let barW = max(3, slot * 0.62)
        let maxCount = max(1, data.map(\.1).max() ?? 1)

        for (i, item) in data.enumerated() {
            let h = chartH * CGFloat(item.1) / CGFloat(maxCount)
            let x = CGFloat(i) * slot + (slot - barW) / 2
            let r = NSRect(x: x, y: baseY - h, width: barW, height: h)
            let color = i == data.count - 1 ? Theme.amber : Theme.blue.withAlphaComponent(0.55)
            color.setFill()
            NSBezierPath(roundedRect: r, xRadius: 2, yRadius: 2).fill()

            if data.count <= 20 || i % 2 == 0 {
                NSAttributedString(string: item.0, attributes: [
                    .font: Theme.mono(7.5), .foregroundColor: Theme.ink3,
                ]).draw(at: NSPoint(x: x + barW / 2 - 14, y: baseY + 4))
            }
            if data.count <= 12 {
                NSAttributedString(string: "\(item.1)", attributes: [
                    .font: Theme.mono(8), .foregroundColor: Theme.ink2,
                ]).draw(at: NSPoint(x: x + barW / 2 - 5, y: baseY - h - 12))
            }
        }
    }
}

final class TimelinePage: PageView, NSTableViewDataSource, NSTableViewDelegate {

    private let chart = TimelineChart()
    private let table = NSTableView()
    private let monthBtn = FlatButton("按月", size: 10)
    private let dayBtn = FlatButton("按日", size: 10)
    private var files: [FNode] = []

    override init(atlas: Atlas) {
        super.init(atlas: atlas)
        wantsLayer = true
        layer?.backgroundColor = Theme.paper.cgColor
        build()
        reload()
    }

    required init?(coder: NSCoder) { fatalError() }

    private func build() {
        monthBtn.onClick = { [weak self] in
            self?.atlas.tlUnit = "month"
            self?.reload()
        }
        dayBtn.onClick = { [weak self] in
            self?.atlas.tlUnit = "day"
            self?.reload()
        }

        let bar = NSView()
        bar.translatesAutoresizingMaskIntoConstraints = false
        bar.wantsLayer = true
        bar.layer?.backgroundColor = Theme.paper.blended(withFraction: 0.5, of: .white)?.cgColor
        let note = lbl("修改时间分布", size: 10, color: Theme.ink3)
        let hs = hstack([monthBtn, dayBtn, vhairline(), note, spacer()], spacing: 6)
        bar.addSubview(hs)
        NSLayoutConstraint.activate([
            hs.leadingAnchor.constraint(equalTo: bar.leadingAnchor, constant: 12),
            hs.trailingAnchor.constraint(equalTo: bar.trailingAnchor, constant: -12),
            hs.centerYAnchor.constraint(equalTo: bar.centerYAnchor),
            bar.heightAnchor.constraint(equalToConstant: 32),
        ])

        table.dataSource = self
        table.delegate = self
        table.rowHeight = 19
        table.headerView = nil
        table.style = .plain
        table.backgroundColor = Theme.paper
        table.selectionHighlightStyle = .regular
        let c1 = NSTableColumn(identifier: .init("main"))
        c1.width = 600
        table.addTableColumn(c1)

        let sc = NSScrollView()
        sc.translatesAutoresizingMaskIntoConstraints = false
        sc.documentView = table
        sc.hasVerticalScroller = true
        sc.autohidesScrollers = true
        sc.drawsBackground = true
        sc.backgroundColor = Theme.paper
        sc.borderType = .noBorder

        addSubview(bar)
        addSubview(chart)
        addSubview(hairline())
        addSubview(sc)
        NSLayoutConstraint.activate([
            bar.leadingAnchor.constraint(equalTo: leadingAnchor),
            bar.trailingAnchor.constraint(equalTo: trailingAnchor),
            bar.topAnchor.constraint(equalTo: topAnchor),

            chart.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 14),
            chart.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -14),
            chart.topAnchor.constraint(equalTo: bar.bottomAnchor, constant: 12),
            chart.heightAnchor.constraint(equalToConstant: 200),

            sc.leadingAnchor.constraint(equalTo: leadingAnchor),
            sc.trailingAnchor.constraint(equalTo: trailingAnchor),
            sc.topAnchor.constraint(equalTo: chart.bottomAnchor, constant: 12),
            sc.bottomAnchor.constraint(equalTo: bottomAnchor),
        ])
    }

    override func reload() {
        monthBtn.active = atlas.tlUnit == "month"
        dayBtn.active = atlas.tlUnit == "day"
        chart.data = atlas.timeline(unit: atlas.tlUnit)
        files = Array(atlas.files.sorted { ($0.mtime ?? .distantPast) > ($1.mtime ?? .distantPast) }.prefix(160))
        table.reloadData()
    }

    func numberOfRows(in tableView: NSTableView) -> Int { files.count }

    func tableView(_ tableView: NSTableView, viewFor tableColumn: NSTableColumn?, row: Int) -> NSView? {
        guard row < files.count else { return nil }
        let f = files[row]
        let cell = NSTableCellView()
        let date = lbl(Fmt.date(f.mtime), size: 9.5, color: Theme.ink3, mono: true)
        date.widthAnchor.constraint(equalToConstant: 76).isActive = true
        let dot = Dot(color: ExtColor.of(f), size: 4)
        let path = lbl(f.path, size: 9.5, color: Theme.ink2, mono: true)
        let size = lbl(Fmt.size(f.size), size: 9, color: Theme.ink3, mono: true)
        size.widthAnchor.constraint(equalToConstant: 56).isActive = true
        size.alignment = .right
        let h = hstack([date, dot, path, spacer(), size], spacing: 8)
        cell.addSubview(h)
        NSLayoutConstraint.activate([
            h.leadingAnchor.constraint(equalTo: cell.leadingAnchor, constant: 14),
            h.trailingAnchor.constraint(equalTo: cell.trailingAnchor, constant: -14),
            h.centerYAnchor.constraint(equalTo: cell.centerYAnchor),
        ])
        return cell
    }

    func tableViewSelectionDidChange(_ notification: Notification) {
        let r = table.selectedRow
        guard r >= 0, r < files.count else { return }
        atlas.selected = files[r].path
    }
}

// MARK: - 快照对比

final class ComparePage: PageView {

    private var aPopup = NSPopUpButton()
    private var bPopup = NSPopUpButton()
    private let body = FillStack(12)

    override init(atlas: Atlas) {
        super.init(atlas: atlas)
        wantsLayer = true
        layer?.backgroundColor = Theme.paper.cgColor
        build()
        reload()
    }

    required init?(coder: NSCoder) { fatalError() }

    private func build() {
        let bar = NSView()
        bar.translatesAutoresizingMaskIntoConstraints = false
        bar.wantsLayer = true
        bar.layer?.backgroundColor = Theme.paper.blended(withFraction: 0.5, of: .white)?.cgColor

        aPopup.target = self
        aPopup.action = #selector(changed)
        aPopup.controlSize = .small
        bPopup.target = self
        bPopup.action = #selector(changed)
        bPopup.controlSize = .small
        let snap = FlatButton("拍快照", icon: "camera", size: 10) { [weak self] in
            self?.atlas.addSnapshot()
            self?.reload()
        }
        let hs = hstack([lbl("A", size: 10, color: Theme.ink3), aPopup,
                         lbl("→", size: 10, color: Theme.ink3), lbl("B", size: 10, color: Theme.ink3), bPopup,
                         spacer(), snap], spacing: 6)
        bar.addSubview(hs)
        NSLayoutConstraint.activate([
            hs.leadingAnchor.constraint(equalTo: bar.leadingAnchor, constant: 12),
            hs.trailingAnchor.constraint(equalTo: bar.trailingAnchor, constant: -12),
            hs.centerYAnchor.constraint(equalTo: bar.centerYAnchor),
            bar.heightAnchor.constraint(equalToConstant: 32),
        ])

        let doc = FlippedView()
        let pad = padded(body, 14, 14, 16, 14)
        doc.addSubview(pad)
        NSLayoutConstraint.activate([
            pad.leadingAnchor.constraint(equalTo: doc.leadingAnchor),
            pad.trailingAnchor.constraint(equalTo: doc.trailingAnchor),
            pad.topAnchor.constraint(equalTo: doc.topAnchor),
            pad.bottomAnchor.constraint(equalTo: doc.bottomAnchor),
        ])
        let sc = scrollWrap(doc)

        addSubview(bar)
        addSubview(sc)
        NSLayoutConstraint.activate([
            bar.leadingAnchor.constraint(equalTo: leadingAnchor),
            bar.trailingAnchor.constraint(equalTo: trailingAnchor),
            bar.topAnchor.constraint(equalTo: topAnchor),
            sc.leadingAnchor.constraint(equalTo: leadingAnchor),
            sc.trailingAnchor.constraint(equalTo: trailingAnchor),
            sc.topAnchor.constraint(equalTo: bar.bottomAnchor),
            sc.bottomAnchor.constraint(equalTo: bottomAnchor),
        ])
    }

    @objc private func changed() { rebuild() }

    override func reload() {
        let snaps = atlas.snapshots
        aPopup.removeAllItems()
        bPopup.removeAllItems()
        for s in snaps {
            let t = "\(s.label) · \(Fmt.date(s.date))"
            aPopup.addItem(withTitle: t)
            bPopup.addItem(withTitle: t)
        }
        if snaps.count >= 2 {
            aPopup.selectItem(at: snaps.count - 2)
            bPopup.selectItem(at: snaps.count - 1)
        }
        rebuild()
    }

    private func rebuild() {
        for v in body.arrangedSubviews { body.removeArrangedSubview(v); v.removeFromSuperview() }
        let snaps = atlas.snapshots

        if snaps.count < 2 {
            let box = FillStack(8)
            box.addArrangedSubview(lblWrap("至少需要两个快照才能对比。", size: 11, color: Theme.ink2))
            box.addArrangedSubview(lblWrap("每次改动目录后点「快照」，就能看到文件数、体积、引用、环的变化。",
                                           size: 10, color: Theme.ink3))
            let b = FlatButton("现在拍一张", size: 11) { [weak self] in
                self?.atlas.addSnapshot()
                self?.reload()
            }
            box.addArrangedSubview(b)
            body.addArrangedSubview(CardView(title: "快照对比", content: box))
            return
        }

        let ai = max(0, aPopup.indexOfSelectedItem)
        let bi = max(0, bPopup.indexOfSelectedItem)
        let a = snaps[min(ai, snaps.count - 1)]
        let b = snaps[min(bi, snaps.count - 1)]

        let cols = hstack([snapCard(a, "A · 基线"), snapCard(b, "B · 当前")], spacing: 8, align: .top)
        cols.distribution = .fillEqually
        body.addArrangedSubview(cols)

        let diff = FillStack(0)

        func row(_ label: String, _ av: Int, _ bv: Int, bytes: Bool = false, inverse: Bool = false) {
            let d = bv - av
            let good = inverse ? d < 0 : d >= 0
            let color: NSColor = d == 0 ? Theme.ink3 : (good ? Theme.green : Theme.red)
            let dText = d == 0 ? "±0" : (d > 0 ? "+" : "") + (bytes ? Fmt.size(abs(d)) : "\(d)")
            let l = lbl(label, size: 10.5, color: Theme.ink2)
            l.widthAnchor.constraint(equalToConstant: 64).isActive = true
            let avL = lbl(bytes ? Fmt.size(av) : "\(av)", size: 9.5, color: Theme.ink3, mono: true)
            let bvL = lbl(bytes ? Fmt.size(bv) : "\(bv)", size: 9.5, color: Theme.ink2, mono: true)
            let dL = lbl(dText, size: 9.5, weight: .medium, color: color, mono: true)
            dL.widthAnchor.constraint(equalToConstant: 78).isActive = true
            dL.alignment = .right
            let h = hstack([l, spacer(), avL, lbl("→", size: 9, color: Theme.ink3), bvL, dL], spacing: 6)
            h.edgeInsets = NSEdgeInsets(top: 4, left: 11, bottom: 4, right: 11)
            diff.addArrangedSubview(h)
        }
        row("文件", a.files, b.files)
        row("目录", a.dirs, b.dirs)
        row("体积", a.bytes, b.bytes, bytes: true)
        row("引用边", a.edges, b.edges)
        row("循环", a.cycles, b.cycles, inverse: true)

        body.addArrangedSubview(CardView(title: "差异", trailing: "\(a.label) → \(b.label)", content: diff))

        let list = FillStack(0)
        for s in snaps.reversed() {
            let l = lbl(s.label, size: 10.5, weight: .medium, color: Theme.ink2)
            let d = lbl(Fmt.date(s.date), size: 9, color: Theme.ink3, mono: true)
            let info = lbl("\(s.files) 文件 · \(Fmt.size(s.bytes))", size: 9, color: Theme.ink3, mono: true)
            let h = hstack([l, d, spacer(), info], spacing: 8)
            h.edgeInsets = NSEdgeInsets(top: 4, left: 11, bottom: 4, right: 11)
            list.addArrangedSubview(h)
        }
        body.addArrangedSubview(CardView(title: "全部快照", trailing: "\(snaps.count) 条", content: list))
    }

    private func snapCard(_ s: Snapshot, _ title: String) -> NSView {
        let box = FillStack(4)
        box.addArrangedSubview(lbl(s.label, size: 11, weight: .medium))
        box.addArrangedSubview(lbl(s.root, size: 9, color: Theme.ink3, mono: true))

        func stat(_ v: String, _ k: String) -> NSView {
            let a = lbl(v, size: 12, weight: .medium, color: Theme.ink, mono: true)
            let b = lbl(k, size: 9, color: Theme.ink3)
            return vstack([a, b], spacing: 0)
        }
        let row = hstack([stat("\(s.files)", "文件"), stat(Fmt.size(s.bytes), "体积"),
                          stat("\(s.edges)", "引用"), stat("\(s.cycles)", "循环")], spacing: 12)
        box.addArrangedSubview(row)
        return CardView(title: title, trailing: Fmt.date(s.date), content: box)
    }
}

// MARK: - 审计报告

final class ReportPage: PageView {

    private var textRef: NSTextView?
    private let copyBtn = FlatButton("复制", icon: "doc.on.doc", size: 10)

    override init(atlas: Atlas) {
        super.init(atlas: atlas)
        wantsLayer = true
        layer?.backgroundColor = Theme.paper.cgColor
        build()
        reload()
    }

    required init?(coder: NSCoder) { fatalError() }

    private func build() {
        let bar = NSView()
        bar.translatesAutoresizingMaskIntoConstraints = false
        bar.wantsLayer = true
        bar.layer?.backgroundColor = Theme.paper.blended(withFraction: 0.5, of: .white)?.cgColor

        copyBtn.onClick = { [weak self] in
            guard let self else { return }
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(self.textRef?.string ?? "", forType: .string)
            self.copyBtn.attributedTitle = NSAttributedString(string: "已复制", attributes: [
                .font: Theme.sans(10), .foregroundColor: Theme.green,
            ])
        }
        let export = FlatButton("导出", icon: "square.and.arrow.up", size: 10) { [weak self] in
            self?.export()
        }
        let hs = hstack([lbl("Markdown", size: 9.5, color: Theme.ink3, mono: true), spacer(), copyBtn, export], spacing: 6)
        bar.addSubview(hs)
        NSLayoutConstraint.activate([
            hs.leadingAnchor.constraint(equalTo: bar.leadingAnchor, constant: 12),
            hs.trailingAnchor.constraint(equalTo: bar.trailingAnchor, constant: -12),
            hs.centerYAnchor.constraint(equalTo: bar.centerYAnchor),
            bar.heightAnchor.constraint(equalToConstant: 32),
        ])

        let sc = NSScrollView()
        sc.translatesAutoresizingMaskIntoConstraints = false
        sc.hasVerticalScroller = true
        sc.autohidesScrollers = true
        sc.drawsBackground = true
        sc.backgroundColor = Theme.paper
        sc.borderType = .noBorder

        let tv = NSTextView(frame: NSRect(x: 0, y: 0, width: 600, height: 400))
        tv.isEditable = false
        tv.isRichText = false
        tv.drawsBackground = true
        tv.backgroundColor = Theme.paper
        tv.textColor = Theme.ink2
        tv.font = Theme.mono(10.5)
        tv.textContainerInset = NSSize(width: 16, height: 14)
        tv.isAutomaticQuoteSubstitutionEnabled = false
        tv.isVerticallyResizable = true
        tv.isHorizontallyResizable = false
        tv.autoresizingMask = [.width]
        tv.minSize = NSSize(width: 0, height: 0)
        tv.maxSize = NSSize(width: CGFloat.greatestFiniteMagnitude, height: CGFloat.greatestFiniteMagnitude)
        tv.textContainer?.widthTracksTextView = true
        tv.textContainer?.containerSize = NSSize(width: 600, height: CGFloat.greatestFiniteMagnitude)
        textRef = tv
        sc.documentView = tv
        sc.hasVerticalScroller = true
        sc.autohidesScrollers = true
        sc.drawsBackground = true
        sc.backgroundColor = Theme.paper
        sc.borderType = .noBorder

        addSubview(bar)
        addSubview(sc)
        NSLayoutConstraint.activate([
            bar.leadingAnchor.constraint(equalTo: leadingAnchor),
            bar.trailingAnchor.constraint(equalTo: trailingAnchor),
            bar.topAnchor.constraint(equalTo: topAnchor),
            sc.leadingAnchor.constraint(equalTo: leadingAnchor),
            sc.trailingAnchor.constraint(equalTo: trailingAnchor),
            sc.topAnchor.constraint(equalTo: bar.bottomAnchor),
            sc.bottomAnchor.constraint(equalTo: bottomAnchor),
        ])
    }

    override func reload() {
        copyBtn.attributedTitle = NSAttributedString(string: "复制", attributes: [
            .font: Theme.sans(10), .foregroundColor: Theme.ink2,
        ])
        textRef?.string = report()
    }

    private func report() -> String {
        var s = "# 结构审计 · \(atlas.root)\n\n"
        s += "生成时间：\(Fmt.date(Date()))　来源：\(atlas.sourceName)\n\n"
        s += "## 概览\n\n"
        s += "- 文件 \(atlas.stats.fileCount)，目录 \(atlas.stats.dirCount)，总体积 \(Fmt.size(atlas.stats.totalBytes))\n"
        s += "- 引用边 \(atlas.stats.extracted)（推断 \(atlas.stats.inferred)），平均体积 \(Fmt.size(Int(atlas.stats.avgSize)))\n"
        s += "- 健康分 \(atlas.stats.health)/100，最大深度 \(atlas.stats.maxDepth)\n\n"

        s += "## 循环依赖\n\n"
        if atlas.sccs.isEmpty {
            s += "未发现循环依赖。\n\n"
        } else {
            for (i, comp) in atlas.sccs.enumerated() {
                s += "### 环 \(i + 1)（\(comp.count) 个文件）\n\n"
                for p in comp { s += "- `\(p)`\n" }
                s += "\n"
            }
        }

        s += "## 分层规则\n\n"
        if atlas.violations.isEmpty {
            s += "所有启用的规则均未违规。\n\n"
        } else {
            for v in atlas.violations.prefix(40) {
                s += "- \(v.rule)：`\(v.s)` → `\(v.t)`\n"
            }
            s += "\n"
        }

        s += "## 枢纽文件\n\n"
        for h in atlas.stats.hubs.prefix(10) {
            s += "- `\(h.node.path)`（度 \(h.degree)）\n"
        }
        s += "\n"

        s += "## 孤立代码文件\n\n"
        if atlas.stats.isolated.isEmpty {
            s += "无。\n\n"
        } else {
            for f in atlas.stats.isolated.prefix(40) { s += "- `\(f.path)`\n" }
            s += "\n"
        }

        s += "## 体积 Top 10\n\n"
        for f in atlas.stats.largest {
            s += "- \(Fmt.size(f.size))　`\(f.path)`\n"
        }
        s += "\n## 类型构成\n\n"
        for k in atlas.stats.kinds {
            s += "- \(k.kind.label)：\(k.count) 个，\(Fmt.size(k.bytes))\n"
        }
        s += "\n---\n\n由卷宗 Folder Atlas 本地生成，数据未离开本机。\n"
        return s
    }

    private func export() {
        let panel = NSSavePanel()
        panel.nameFieldStringValue = "atlas-\(atlas.root).md"
        panel.allowedContentTypes = [.plainText]
        if panel.runModal() == .OK, let url = panel.url {
            try? (textRef?.string ?? "").write(to: url, atomically: true, encoding: .utf8)
        }
    }
}

// MARK: - 命令面板

final class PalettePanel: NSObject, NSTableViewDataSource, NSTableViewDelegate, NSWindowDelegate {

    private static var current: PalettePanel?

    private let atlas: Atlas
    private let window: NSWindow
    private let field = NSSearchField()
    private let table = NSTableView()
    private var items: [(String, String, String, () -> Void)] = []
    private var filtered: [(String, String, String, () -> Void)] = []

    init(atlas: Atlas) {
        self.atlas = atlas
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 470, height: 360),
                          styleMask: [.titled], backing: .buffered, defer: false)
        window.title = "命令"
        super.init()
        window.delegate = self
        build()
    }

    private func build() {
        let root = NSView()
        root.wantsLayer = true
        root.layer?.backgroundColor = Theme.paper.cgColor

        field.placeholderString = "搜索视图、项目、枢纽…"
        field.font = Theme.sans(13)
        field.target = self
        field.action = #selector(commit)
        field.controlSize = .large

        table.dataSource = self
        table.delegate = self
        table.rowHeight = 26
        table.headerView = nil
        table.style = .plain
        table.backgroundColor = Theme.paper
        let col = NSTableColumn(identifier: .init("c"))
        col.width = 440
        table.addTableColumn(col)

        let sc = NSScrollView()
        sc.translatesAutoresizingMaskIntoConstraints = false
        sc.documentView = table
        sc.hasVerticalScroller = true
        sc.autohidesScrollers = true
        sc.drawsBackground = false
        sc.borderType = .noBorder

        field.translatesAutoresizingMaskIntoConstraints = false
        root.addSubview(field)
        root.addSubview(hairline())
        root.addSubview(sc)
        let sep = root.subviews[1]
        NSLayoutConstraint.activate([
            field.leadingAnchor.constraint(equalTo: root.leadingAnchor, constant: 12),
            field.trailingAnchor.constraint(equalTo: root.trailingAnchor, constant: -12),
            field.topAnchor.constraint(equalTo: root.topAnchor, constant: 12),
            sep.leadingAnchor.constraint(equalTo: root.leadingAnchor),
            sep.trailingAnchor.constraint(equalTo: root.trailingAnchor),
            sep.topAnchor.constraint(equalTo: field.bottomAnchor, constant: 10),
            sc.leadingAnchor.constraint(equalTo: root.leadingAnchor),
            sc.trailingAnchor.constraint(equalTo: root.trailingAnchor),
            sc.topAnchor.constraint(equalTo: sep.bottomAnchor),
            sc.bottomAnchor.constraint(equalTo: root.bottomAnchor),
        ])
        window.contentView = root

        buildItems()
        filtered = items
    }

    private func buildItems() {
        var out: [(String, String, String, () -> Void)] = []
        for v in ViewKind.allCases {
            out.append(("跳到 · \(v.label)", "视图", v.symbol, { [weak self] in self?.atlas.view = v }))
        }
        out.append(("打开文件夹…", "⌘O", "folder", { [weak self] in self?.atlas.pickFolder() }))
        out.append(("拍一张快照", "⌘S", "camera", { [weak self] in self?.atlas.addSnapshot() }))
        for p in atlas.projects {
            out.append(("聚焦项目 · \(p.name)", p.path, "square.stack", { [weak self] in self?.atlas.setProject(p) }))
        }
        for h in atlas.stats.hubs.prefix(6) {
            out.append(("枢纽 · \(h.node.name)", "度 \(h.degree)", "point.3.connected.trianglepath.dotted",
                        { [weak self] in self?.atlas.selected = h.node.path }))
        }
        items = out
    }

    static func present(in window: NSWindow?, atlas: Atlas) {
        let p = PalettePanel(atlas: atlas)
        current = p
        if let window {
            window.beginSheet(p.window) { _ in current = nil }
        } else if let host = NSApp.keyWindow {
            host.beginSheet(p.window) { _ in current = nil }
        } else {
            p.window.makeKeyAndOrderFront(nil)
            NSApp.activate(ignoringOtherApps: true)
        }
        p.window.makeFirstResponder(p.field)
    }

    @objc private func commit() {
        if filtered.isEmpty { return }
        let item = filtered[max(0, table.selectedRow)]
        close()
        item.3()
    }

    private func close() {
        if let parent = window.sheetParent {
            parent.endSheet(window)
        } else {
            window.close()
        }
        PalettePanel.current = nil
    }

    func controlTextDidChange(_ obj: Notification) {
        let q = field.stringValue.lowercased()
        filtered = q.isEmpty ? items : items.filter {
            $0.0.lowercased().contains(q) || $0.1.lowercased().contains(q)
        }
        table.reloadData()
        if !filtered.isEmpty { table.selectRowIndexes(IndexSet(integer: 0), byExtendingSelection: false) }
    }

    func numberOfRows(in tableView: NSTableView) -> Int { filtered.count }

    func tableView(_ tableView: NSTableView, viewFor tableColumn: NSTableColumn?, row: Int) -> NSView? {
        guard row < filtered.count else { return nil }
        let item = filtered[row]
        let cell = NSTableCellView()
        let icon = NSImageView()
        icon.image = NSImage(systemSymbolName: item.2, accessibilityDescription: nil)
        icon.contentTintColor = Theme.ink3
        icon.symbolConfiguration = NSImage.SymbolConfiguration(pointSize: 10, weight: .regular)
        icon.widthAnchor.constraint(equalToConstant: 16).isActive = true
        let t = lbl(item.0, size: 12)
        let hint = lbl(item.1, size: 9, color: Theme.ink3, mono: true)
        let h = hstack([icon, t, spacer(), hint], spacing: 8)
        cell.addSubview(h)
        NSLayoutConstraint.activate([
            h.leadingAnchor.constraint(equalTo: cell.leadingAnchor, constant: 12),
            h.trailingAnchor.constraint(equalTo: cell.trailingAnchor, constant: -12),
            h.centerYAnchor.constraint(equalTo: cell.centerYAnchor),
        ])
        return cell
    }

    func tableViewSelectionDidChange(_ notification: Notification) {}

    func windowDidResignKey(_ notification: Notification) {
        if window.sheetParent != nil { close() }
    }
}
