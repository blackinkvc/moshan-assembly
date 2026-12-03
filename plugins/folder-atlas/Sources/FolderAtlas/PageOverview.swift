import AppKit

// MARK: - 小卡

func kpiCard(_ label: String, _ value: String, _ sub: String,
             accent: NSColor = Theme.ink) -> NSView {
    let box = NSView()
    box.translatesAutoresizingMaskIntoConstraints = false
    box.wantsLayer = true
    box.layer?.backgroundColor = Theme.panel.cgColor
    box.layer?.cornerRadius = 9
    box.layer?.borderWidth = 1
    box.layer?.borderColor = Theme.line.cgColor

    let l = lbl(label, size: 10, color: Theme.ink3)
    let v = lbl(value, size: 17, weight: .medium, color: accent, mono: true)
    let s = lbl(sub, size: 9.5, color: Theme.ink3)
    let stack = vstack([l, v, s], spacing: 2, align: .width)
    box.addSubview(stack)
    NSLayoutConstraint.activate([
        stack.leadingAnchor.constraint(equalTo: box.leadingAnchor, constant: 10),
        stack.trailingAnchor.constraint(equalTo: box.trailingAnchor, constant: -10),
        stack.topAnchor.constraint(equalTo: box.topAnchor, constant: 9),
        stack.bottomAnchor.constraint(equalTo: box.bottomAnchor, constant: -9),
    ])
    return box
}

private func hRow(_ views: [NSView], spacing: CGFloat = 6) -> NSStackView {
    hstack(views, spacing: spacing)
}

// MARK: - 总览

final class OverviewPage: PageView {

    private let scrollDoc = FlippedView()
    private let stack = FillStack(12)

    override init(atlas: Atlas) {
        super.init(atlas: atlas)
        wantsLayer = true
        layer?.backgroundColor = Theme.paper.cgColor

        let pad = padded(stack, 14, 14, 18, 14)
        scrollDoc.addSubview(pad)
        NSLayoutConstraint.activate([
            pad.leadingAnchor.constraint(equalTo: scrollDoc.leadingAnchor),
            pad.trailingAnchor.constraint(equalTo: scrollDoc.trailingAnchor),
            pad.topAnchor.constraint(equalTo: scrollDoc.topAnchor),
            pad.bottomAnchor.constraint(equalTo: scrollDoc.bottomAnchor),
        ])
        let sc = scrollWrap(scrollDoc)
        addSubview(sc)
        NSLayoutConstraint.activate([
            sc.leadingAnchor.constraint(equalTo: leadingAnchor),
            sc.trailingAnchor.constraint(equalTo: trailingAnchor),
            sc.topAnchor.constraint(equalTo: topAnchor),
            sc.bottomAnchor.constraint(equalTo: bottomAnchor),
        ])
        reload()
    }

    required init?(coder: NSCoder) { fatalError() }

    override func reload() {
        guard atlas.root.isEmpty == false else { return }
        for v in stack.arrangedSubviews { stack.removeArrangedSubview(v); v.removeFromSuperview() }

        // KPI 4×2
        let s = atlas.stats
        var row1: [NSView] = []
        row1.append(kpiCard("文件", Fmt.num(s.fileCount), "\(s.dirCount) 个目录"))
        row1.append(kpiCard("总体积", Fmt.size(s.totalBytes), "均 \(Fmt.size(Int(s.avgSize)))"))
        row1.append(kpiCard("引用边", "\(s.extracted)", "推断 \(s.inferred) 条", accent: Theme.blue))
        row1.append(kpiCard("循环依赖", "\(atlas.sccs.count)",
                            atlas.sccs.isEmpty ? "无环" : "需拆解",
                            accent: atlas.sccs.isEmpty ? Theme.green : Theme.red))
        var row2: [NSView] = []
        row2.append(kpiCard("孤立代码", "\(s.isolated.count)", "零引用文件",
                            accent: s.isolated.isEmpty ? Theme.green : Theme.amber))
        row2.append(kpiCard("最大深度", "\(s.maxDepth)", "目录层级"))
        row2.append(kpiCard("扩展名", "\(Set(atlas.files.map(\.ext)).count)", "种文件类型"))
        row2.append(kpiCard("规则违规", "\(atlas.violations.count)", "分层约束",
                            accent: atlas.violations.isEmpty ? Theme.green : Theme.red))

        stack.addArrangedSubview(equalRow(row1))
        stack.addArrangedSubview(equalRow(row2))

        // 两列
        let colA = vstack([compositionCard(), largestDirsCard()], spacing: 12, align: .width)
        let colB = vstack([healthCard(), hubsCard(), largestFilesCard()], spacing: 12, align: .width)
        let two = hstack([colA, colB], spacing: 12, align: .top)
        two.distribution = .fillEqually
        stack.addArrangedSubview(two)

        if !atlas.commList.isEmpty {
            stack.addArrangedSubview(communitiesCard())
        }
    }

    private func equalRow(_ views: [NSView]) -> NSView {
        let s = hstack(views, spacing: 8, align: .top)
        s.distribution = .fillEqually
        return s
    }

    private func kvLine(_ a: NSView, _ b: NSView) -> NSView {
        hstack([a, spacer(), b], spacing: 4)
    }

    // MARK: 卡片

    private func compositionCard() -> NSView {
        let rows = FillStack(6)
        let total = max(1, atlas.stats.fileCount)
        for item in atlas.stats.kinds {
            let dot = Dot(color: item.kind.color, size: 6)
            let name = lbl(item.kind.label, size: 10.5, color: Theme.ink2)
            name.widthAnchor.constraint(equalToConstant: 32).isActive = true
            let bar = BarView(height: 5)
            bar.ratio = Double(item.count) / Double(total)
            bar.color = item.kind.color
            bar.widthAnchor.constraint(equalToConstant: 150).isActive = true
            let cnt = lbl("\(item.count)", size: 9.5, color: Theme.ink3, mono: true)
            cnt.widthAnchor.constraint(equalToConstant: 36).isActive = true
            cnt.alignment = .right
            let bytes = lbl(Fmt.size(item.bytes), size: 9, color: Theme.ink3, mono: true)
            bytes.widthAnchor.constraint(equalToConstant: 56).isActive = true
            bytes.alignment = .right
            rows.addArrangedSubview(hstack([dot, name, bar, cnt, bytes], spacing: 7))
        }
        return CardView(title: "构成", trailing: "按类型", content: rows)
    }

    private func largestDirsCard() -> NSView {
        let rows = FillStack(5)
        let top = atlas.dirs.filter(\.isDir).sorted { $0.size > $1.size }.prefix(8)
        for d in top {
            let row = HoverRow()
            let name = lbl(d.path, size: 10, color: Theme.ink2, mono: true)
            name.widthAnchor.constraint(equalToConstant: 120).isActive = true
            name.lineBreakMode = .byTruncatingHead
            let bar = BarView(height: 5)
            bar.ratio = Double(d.size) / Double(max(1, atlas.stats.totalBytes))
            bar.color = atlas.dominantColor(d.path)
            let size = lbl(Fmt.size(d.size), size: 9.5, color: Theme.ink3, mono: true)
            size.widthAnchor.constraint(equalToConstant: 58).isActive = true
            size.alignment = .right
            let h = hstack([name, bar, size], spacing: 7)
            h.translatesAutoresizingMaskIntoConstraints = false
            row.addSubview(h)
            NSLayoutConstraint.activate([
                h.leadingAnchor.constraint(equalTo: row.leadingAnchor),
                h.trailingAnchor.constraint(equalTo: row.trailingAnchor),
                h.topAnchor.constraint(equalTo: row.topAnchor, constant: 1),
                h.bottomAnchor.constraint(equalTo: row.bottomAnchor, constant: -1),
            ])
            row.onClick = { [weak self] in
                self?.atlas.tmPath = d.path
                self?.atlas.view = .size
            }
            rows.addArrangedSubview(row)
            row.widthAnchor.constraint(equalTo: rows.widthAnchor).isActive = true
        }
        return CardView(title: "最大目录", trailing: "按体积", content: rows)
    }

    private func healthCard() -> NSView {
        let score = atlas.stats.health
        let color: NSColor = score >= 85 ? Theme.green : (score >= 65 ? Theme.amber : Theme.red)
        let big = lbl("\(score)", size: 22, weight: .medium, color: color, mono: true)
        let unit = lbl("/100", size: 9, color: Theme.ink3, mono: true)
        let grade = lbl(score >= 85 ? "良好" : (score >= 65 ? "可接受" : "需治理"),
                        size: 10, color: color)
        let head = hstack([big, unit, spacer(), grade], spacing: 2, align: .lastBaseline)

        let bar = BarView(height: 5)
        bar.ratio = Double(score) / 100
        bar.color = color

        let issues = FillStack(3)
        var any = false
        func addIssue(_ t: String, _ d: String, _ c: NSColor) {
            any = true
            let dot = Dot(color: c, size: 4)
            issues.addArrangedSubview(hstack([dot, lbl(t, size: 10, color: Theme.ink2), spacer(),
                                              lbl(d, size: 9, color: c, mono: true)], spacing: 5))
        }
        if !atlas.sccs.isEmpty { addIssue("循环依赖", "\(atlas.sccs.count) 组", Theme.red) }
        if !atlas.stats.isolated.isEmpty { addIssue("孤立代码文件", "\(atlas.stats.isolated.count) 个", Theme.amber) }
        if atlas.stats.maxDepth > 8 { addIssue("目录过深", "\(atlas.stats.maxDepth) 层", Theme.amber) }
        if !atlas.violations.isEmpty { addIssue("分层违规", "\(atlas.violations.count) 处", Theme.red) }
        if atlas.files.count > 6000 { addIssue("文件量偏大", "\(atlas.files.count)", Theme.ink3) }
        if !any {
            issues.addArrangedSubview(lbl("没有发现明显结构问题", size: 10, color: Theme.green))
        }

        let box = FillStack(6)
        box.addArrangedSubview(head)
        box.addArrangedSubview(bar)
        box.addArrangedSubview(issues)
        return CardView(title: "体检", trailing: nil, content: box)
    }

    private func hubsCard() -> NSView {
        let rows = FillStack(4)
        let top = atlas.stats.hubs.first?.degree ?? 1
        if atlas.stats.hubs.isEmpty {
            rows.addArrangedSubview(lbl("没有引用关系", size: 10, color: Theme.ink3))
        }
        for h in atlas.stats.hubs.prefix(8) {
            let row = HoverRow()
            let name = lbl(h.node.name, size: 9.5, color: Theme.ink2, mono: true)
            name.widthAnchor.constraint(equalToConstant: 110).isActive = true
            let bar = BarView(height: 4)
            bar.ratio = Double(h.degree) / Double(max(1, top))
            bar.color = Theme.blue
            let d = lbl("\(h.degree)", size: 9, color: Theme.ink3, mono: true)
            d.widthAnchor.constraint(equalToConstant: 24).isActive = true
            d.alignment = .right
            let hh = hstack([name, bar, d], spacing: 7)
            hh.translatesAutoresizingMaskIntoConstraints = false
            row.addSubview(hh)
            NSLayoutConstraint.activate([
                hh.leadingAnchor.constraint(equalTo: row.leadingAnchor),
                hh.trailingAnchor.constraint(equalTo: row.trailingAnchor),
                hh.topAnchor.constraint(equalTo: row.topAnchor, constant: 1),
                hh.bottomAnchor.constraint(equalTo: row.bottomAnchor, constant: -1),
            ])
            row.onClick = { [weak self] in self?.atlas.selected = h.node.path }
            rows.addArrangedSubview(row)
            row.widthAnchor.constraint(equalTo: rows.widthAnchor).isActive = true
        }
        return CardView(title: "枢纽", trailing: "出+入度", content: rows)
    }

    private func largestFilesCard() -> NSView {
        let rows = FillStack(4)
        for f in atlas.stats.largest.prefix(8) {
            let row = HoverRow()
            let dot = Dot(color: ExtColor.of(f), size: 5)
            let name = lbl(f.name, size: 9.5, color: Theme.ink2, mono: true)
            let size = lbl(Fmt.size(f.size), size: 9, color: Theme.ink3, mono: true)
            let h = hstack([dot, name, spacer(), size], spacing: 6)
            h.translatesAutoresizingMaskIntoConstraints = false
            row.addSubview(h)
            NSLayoutConstraint.activate([
                h.leadingAnchor.constraint(equalTo: row.leadingAnchor),
                h.trailingAnchor.constraint(equalTo: row.trailingAnchor),
                h.topAnchor.constraint(equalTo: row.topAnchor, constant: 1),
                h.bottomAnchor.constraint(equalTo: row.bottomAnchor, constant: -1),
            ])
            row.onClick = { [weak self] in self?.atlas.selected = f.path }
            rows.addArrangedSubview(row)
            row.widthAnchor.constraint(equalTo: rows.widthAnchor).isActive = true
        }
        return CardView(title: "最大文件", trailing: "Top 8", content: rows)
    }

    private func communitiesCard() -> NSView {
        let rows = FillStack(6)
        var line: [NSView] = []
        for (i, c) in atlas.commList.prefix(9).enumerated() {
            let bar = NSView()
            bar.translatesAutoresizingMaskIntoConstraints = false
            bar.wantsLayer = true
            bar.layer?.backgroundColor = c.color.cgColor
            bar.layer?.cornerRadius = 1.5
            bar.widthAnchor.constraint(equalToConstant: 3).isActive = true
            bar.heightAnchor.constraint(equalToConstant: 22).isActive = true

            let name = lbl(c.dominantDir.isEmpty ? "（混合）" : c.dominantDir, size: 10, weight: .medium, mono: true)
            name.lineBreakMode = .byTruncatingHead
            let sub = lbl("\(c.paths.count) 文件 · \(Fmt.size(c.size))", size: 8.5, color: Theme.ink3, mono: true)
            let txt = vstack([name, sub], spacing: 1)
            let cell = NSView()
            cell.translatesAutoresizingMaskIntoConstraints = false
            cell.wantsLayer = true
            cell.layer?.backgroundColor = Theme.paper.cgColor
            cell.layer?.cornerRadius = 5
            let h = hstack([bar, txt, spacer()], spacing: 6)
            cell.addSubview(h)
            NSLayoutConstraint.activate([
                h.leadingAnchor.constraint(equalTo: cell.leadingAnchor, constant: 7),
                h.trailingAnchor.constraint(equalTo: cell.trailingAnchor, constant: -7),
                h.topAnchor.constraint(equalTo: cell.topAnchor, constant: 4),
                h.bottomAnchor.constraint(equalTo: cell.bottomAnchor, constant: -4),
            ])
            line.append(cell)
            if line.count == 3 || i == min(8, atlas.commList.count - 1) {
                let row = hstack(line, spacing: 6, align: .top)
                row.distribution = .fillEqually
                rows.addArrangedSubview(row)
                line = []
            }
        }
        return CardView(title: "社区", trailing: "标签传播 · \(atlas.commList.count) 个", content: rows)
    }
}

// MARK: - 目录树

private final class TreeItem: NSObject {
    let node: FNode
    init(_ n: FNode) { self.node = n }
}

final class TreePage: PageView, NSOutlineViewDataSource, NSOutlineViewDelegate {

    private let outline = NSOutlineView()
    private let scroll = NSScrollView()
    private var cache: [String: [TreeItem]] = [:]
    private var sortBtns: [String: FlatButton] = [:]
    private var depthLabel = lbl("", size: 9.5, color: Theme.ink3, mono: true)
    private var updating = false

    override init(atlas: Atlas) {
        super.init(atlas: atlas)
        wantsLayer = true
        layer?.backgroundColor = Theme.paper.cgColor
        build()
        reload()
    }

    required init?(coder: NSCoder) { fatalError() }

    private func build() {
        // 工具栏
        let bar = NSView()
        bar.translatesAutoresizingMaskIntoConstraints = false
        bar.wantsLayer = true
        bar.layer?.backgroundColor = Theme.paper.blended(withFraction: 0.5, of: .white)?.cgColor

        var items: [NSView] = []
        for (key, title) in [("size", "体积"), ("name", "名称"), ("mtime", "时间")] {
            let b = FlatButton(title, size: 11) { [weak self] in
                guard let self else { return }
                self.atlas.treeSort = key
                self.cache.removeAll()
                self.reload()
            }
            b.active = atlas.treeSort == key
            sortBtns[key] = b
            items.append(b)
        }
        items.append(vhairline())
        let expand2 = FlatButton("展开两层", icon: "chevron.down", size: 10) { [weak self] in self?.expandLevels(2) }
        let collapse = FlatButton("收起", icon: "chevron.up", size: 10) { [weak self] in
            guard let self else { return }
            for i in stride(from: self.outline.numberOfRows - 1, through: 0, by: -1) {
                self.outline.collapseItem(self.outline.item(atRow: i))
            }
        }
        items.append(expand2)
        items.append(collapse)
        items.append(spacer())
        items.append(depthLabel)
        let s = hstack(items, spacing: 6)
        bar.addSubview(s)
        NSLayoutConstraint.activate([
            s.leadingAnchor.constraint(equalTo: bar.leadingAnchor, constant: 12),
            s.trailingAnchor.constraint(equalTo: bar.trailingAnchor, constant: -12),
            s.centerYAnchor.constraint(equalTo: bar.centerYAnchor),
            bar.heightAnchor.constraint(equalToConstant: 32),
        ])

        outline.dataSource = self
        outline.delegate = self
        outline.rowHeight = 20
        outline.indentationPerLevel = 13
        outline.style = .plain
        outline.backgroundColor = Theme.paper
        outline.gridStyleMask = []
        outline.usesAlternatingRowBackgroundColors = false
        outline.selectionHighlightStyle = .regular
        outline.floatsGroupRows = false
        outline.allowsMultipleSelection = false
        outline.headerView = nil

        let cName = NSTableColumn(identifier: .init("name"))
        cName.title = "名称"
        cName.minWidth = 220
        cName.width = 420
        let cSize = NSTableColumn(identifier: .init("size"))
        cSize.title = "大小"
        cSize.width = 84
        cSize.minWidth = 70
        let cDate = NSTableColumn(identifier: .init("date"))
        cDate.title = "修改"
        cDate.width = 84
        cDate.minWidth = 70
        outline.addTableColumn(cName)
        outline.addTableColumn(cSize)
        outline.addTableColumn(cDate)
        outline.outlineTableColumn = cName
        outline.columnAutoresizingStyle = .firstColumnOnlyAutoresizingStyle
        cName.resizingMask = .autoresizingMask
        cSize.resizingMask = []
        cDate.resizingMask = []

        scroll.translatesAutoresizingMaskIntoConstraints = false
        scroll.documentView = outline
        scroll.hasVerticalScroller = true
        scroll.autohidesScrollers = true
        scroll.drawsBackground = true
        scroll.backgroundColor = Theme.paper
        scroll.borderType = .noBorder

        addSubview(bar)
        addSubview(scroll)

        NSLayoutConstraint.activate([
            bar.leadingAnchor.constraint(equalTo: leadingAnchor),
            bar.trailingAnchor.constraint(equalTo: trailingAnchor),
            bar.topAnchor.constraint(equalTo: topAnchor),
            scroll.leadingAnchor.constraint(equalTo: leadingAnchor),
            scroll.trailingAnchor.constraint(equalTo: trailingAnchor),
            scroll.topAnchor.constraint(equalTo: bar.bottomAnchor),
            scroll.bottomAnchor.constraint(equalTo: bottomAnchor),
        ])
    }

    override func reload() {
        guard !atlas.root.isEmpty else { return }
        cache.removeAll()
        outline.reloadData()
        expandLevels(2)
        for (k, b) in sortBtns { b.active = atlas.treeSort == k }
        depthLabel.stringValue = "\(outline.numberOfRows) 行"
    }

    private func expandLevels(_ n: Int) {
        guard outline.numberOfRows > 0 else { return }
        var rowsToExpand: [Int] = []
        for r in 0..<outline.numberOfRows {
            if outline.level(forRow: r) < n - 1 { rowsToExpand.append(r) }
        }
        for r in rowsToExpand.reversed() {
            if let item = outline.item(atRow: r) { outline.expandItem(item) }
        }
        depthLabel.stringValue = "\(outline.numberOfRows) 行"
    }

    private func children(of item: TreeItem?) -> [TreeItem] {
        let dir: String
        if let item {
            guard item.node.isDir else { return [] }
            dir = item.node.path
        } else {
            dir = atlas.filterPath ?? atlas.root
        }
        if let c = cache[dir] { return c }
        let list = atlas.children(of: dir).map { TreeItem($0) }
        cache[dir] = list
        return list
    }

    func outlineView(_ outlineView: NSOutlineView, numberOfChildrenOfItem item: Any?) -> Int {
        children(of: item as? TreeItem).count
    }

    func outlineView(_ outlineView: NSOutlineView, child index: Int, ofItem item: Any?) -> Any {
        children(of: item as? TreeItem)[index]
    }

    func outlineView(_ outlineView: NSOutlineView, isItemExpandable item: Any) -> Bool {
        guard let t = item as? TreeItem, t.node.isDir else { return false }
        return !atlas.children(of: t.node.path).isEmpty
    }

    func outlineView(_ outlineView: NSOutlineView, viewFor tableColumn: NSTableColumn?, item: Any) -> NSView? {
        guard let t = item as? TreeItem, let col = tableColumn else { return nil }
        let n = t.node
        let cell = NSTableCellView()

        switch col.identifier.rawValue {
        case "size":
            let s = n.isDir ? "\(n.count) 项" : Fmt.size(n.size)
            let l = lbl(s, size: 9.5, color: Theme.ink3, mono: true)
            l.alignment = .right
            cell.addSubview(l)
            l.translatesAutoresizingMaskIntoConstraints = false
            NSLayoutConstraint.activate([
                l.trailingAnchor.constraint(equalTo: cell.trailingAnchor, constant: -6),
                l.centerYAnchor.constraint(equalTo: cell.centerYAnchor),
            ])
        case "date":
            let l = lbl(Fmt.date(n.mtime), size: 9, color: Theme.ink3, mono: true)
            l.alignment = .right
            cell.addSubview(l)
            l.translatesAutoresizingMaskIntoConstraints = false
            NSLayoutConstraint.activate([
                l.trailingAnchor.constraint(equalTo: cell.trailingAnchor, constant: -6),
                l.centerYAnchor.constraint(equalTo: cell.centerYAnchor),
            ])
        default:
            let icon = NSImageView()
            icon.image = NSImage(systemSymbolName: n.isDir ? "folder" : "doc", accessibilityDescription: nil)
            icon.symbolConfiguration = NSImage.SymbolConfiguration(pointSize: 9, weight: .regular)
            icon.contentTintColor = n.isDir ? Theme.amber : ExtColor.of(n)
            icon.translatesAutoresizingMaskIntoConstraints = false
            icon.widthAnchor.constraint(equalToConstant: 13).isActive = true

            let text = NSMutableAttributedString(string: n.name, attributes: [
                .font: Theme.sans(11.5, n.isDir ? .medium : .regular),
                .foregroundColor: Theme.ink,
            ])
            if atlas.isInCycle(n.path) {
                text.append(NSAttributedString(string: "  循环", attributes: [
                    .font: Theme.sans(8.5, .medium), .foregroundColor: Theme.red,
                ]))
            } else if !n.isDir, (atlas.deg[n.path] ?? 0) >= max(6, (atlas.stats.hubs.first?.degree ?? 6) / 2) {
                text.append(NSAttributedString(string: "  枢纽", attributes: [
                    .font: Theme.sans(8.5, .medium), .foregroundColor: Theme.blue,
                ]))
            }
            let l = NSTextField(labelWithAttributedString: text)
            l.lineBreakMode = .byTruncatingTail
            cell.textField = l
            let h = hstack([icon, l, spacer()], spacing: 5)
            cell.addSubview(h)
            NSLayoutConstraint.activate([
                h.leadingAnchor.constraint(equalTo: cell.leadingAnchor, constant: 1),
                h.trailingAnchor.constraint(equalTo: cell.trailingAnchor),
                h.centerYAnchor.constraint(equalTo: cell.centerYAnchor),
            ])
        }
        return cell
    }

    func outlineViewSelectionDidChange(_ notification: Notification) {
        guard !updating else { return }
        let r = outline.selectedRow
        guard r >= 0, let item = outline.item(atRow: r) as? TreeItem else { return }
        atlas.selected = item.node.path
    }

    override func selectionChanged() {
        guard let sel = atlas.selected else { return }
        if updating { return }
        updating = true
        defer { updating = false }
        for r in 0..<outline.numberOfRows {
            if let t = outline.item(atRow: r) as? TreeItem, t.node.path == sel {
                outline.rowView(atRow: r, makeIfNecessary: false)?.isEmphasized = true
                outline.selectRowIndexes(IndexSet(integer: r), byExtendingSelection: false)
                outline.scrollRowToVisible(r)
                return
            }
        }
    }
}
