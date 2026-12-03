import AppKit
import UniformTypeIdentifiers

// MARK: - 时间线

/// 堆叠柱状图：按月/周/日分桶，按文件类型堆叠，支持悬停与回放
final class TimelineChart: NSView {
    var buckets: [TlBucket] = [] { didSet { needsDisplay = true } }
    /// 0…1，回放时逐段显示
    var progress: CGFloat = 1 { didSet { needsDisplay = true } }
    var hoverIndex: Int? { didSet { needsDisplay = true } }
    var onClick: ((Int) -> Void)?
    var onHover: ((Int?) -> Void)?

    private let axisW: CGFloat = 40
    private let topPad: CGFloat = 14
    private let bottomPad: CGFloat = 24

    override var isFlipped: Bool { true }

    init() {
        super.init(frame: .zero)
        translatesAutoresizingMaskIntoConstraints = false
        wantsLayer = true
        layer?.backgroundColor = Theme.paper.cgColor
    }

    required init?(coder: NSCoder) { fatalError() }

    // MARK: 布局

    private var plot: NSRect {
        NSRect(x: axisW, y: topPad,
               width: max(10, bounds.width - axisW - 10),
               height: max(10, bounds.height - topPad - bottomPad))
    }

    private func slotWidth() -> CGFloat {
        plot.width / CGFloat(max(1, buckets.count))
    }

    private func barWidth() -> CGFloat {
        min(72, max(4, slotWidth() * 0.54))
    }

    private func barRect(_ i: Int) -> NSRect {
        let slot = slotWidth()
        let w = barWidth()
        return NSRect(x: plot.minX + CGFloat(i) * slot + (slot - w) / 2,
                      y: plot.minY, width: w, height: plot.height)
    }

    private var maxValue: Int { max(1, buckets.map(\.total).max() ?? 1) }

    // MARK: 绘制

    override func draw(_ dirtyRect: NSRect) {
        Theme.paper.setFill()
        bounds.fill()

        guard !buckets.isEmpty else {
            NSAttributedString(string: "没有可用的修改时间", attributes: [
                .font: Theme.sans(11), .foregroundColor: Theme.ink3,
            ]).draw(at: NSPoint(x: 14, y: 14))
            return
        }

        let p = plot
        let maxV = maxValue
        let steps = 3
        let labelFont = Theme.mono(8)
        let gridColor = Theme.lineSoft

        // Y 轴刻度与网格
        for k in 0...steps {
            let frac = CGFloat(k) / CGFloat(steps)
            let y = p.maxY - p.height * frac
            let path = NSBezierPath()
            path.move(to: NSPoint(x: p.minX, y: y))
            path.line(to: NSPoint(x: p.maxX, y: y))
            (k == 0 ? Theme.line : gridColor).setStroke()
            path.lineWidth = k == 0 ? 1 : 0.7
            if k > 0 { path.setLineDash([2, 3], count: 2, phase: 0) }
            path.stroke()
            let v = Int((Double(maxV) * Double(k) / Double(steps)).rounded())
            let t = NSAttributedString(string: "\(v)", attributes: [
                .font: labelFont, .foregroundColor: Theme.ink3,
            ])
            let sz = t.size()
            t.draw(at: NSPoint(x: p.minX - sz.width - 6, y: y - sz.height / 2))
        }

        // 柱子
        let shown = Int((CGFloat(buckets.count) * progress).rounded(.up))
        var labelRects: [NSRect] = []
        for (i, b) in buckets.enumerated() where i < shown {
            let r = barRect(i)
            let totalH = p.height * CGFloat(b.total) / CGFloat(maxV)
            guard totalH > 0.2 else { continue }

            var y = p.maxY
            let kinds = FileKind.allCases.filter { (b.kinds[$0] ?? 0) > 0 }
            for kd in kinds {
                let c = b.kinds[kd] ?? 0
                let h = totalH * CGFloat(c) / CGFloat(max(1, b.total))
                let seg = NSRect(x: r.minX, y: y - h + 0.5, width: r.width, height: max(0.6, h - 1))
                var col = kd.color
                if hoverIndex != nil && hoverIndex != i {
                    col = col.withAlphaComponent(0.35)
                }
                col.setFill()
                // 顶部一段带圆角，其余方角
                let path = NSBezierPath(roundedRect: seg, xRadius: min(2, seg.width / 2), yRadius: min(2, seg.width / 2))
                path.fill()
                y -= h
            }

            if hoverIndex == i {
                Theme.ink.withAlphaComponent(0.55).setStroke()
                let path = NSBezierPath(roundedRect: r.insetBy(dx: -2, dy: 0), xRadius: 3, yRadius: 3)
                path.lineWidth = 1
                path.stroke()
            }

            // 顶部数值（空间够时）
            if slotWidth() > 22, b.total > 0 {
                let t = NSAttributedString(string: "\(b.total)", attributes: [
                    .font: Theme.mono(8, .medium),
                    .foregroundColor: hoverIndex == i ? Theme.ink : Theme.ink3,
                ])
                let sz = t.size()
                t.draw(at: NSPoint(x: r.midX - sz.width / 2, y: p.maxY - totalH - sz.height - 1))
            }

            // X 轴标签：按空间稀疏显示，末端与首个必显示
            labelRects.append(r)
            let every = max(1, Int(ceil(34 / max(1, slotWidth()))))
            let show = i == 0 || i == buckets.count - 1 || i % every == 0
            if show {
                let t = NSAttributedString(string: b.label, attributes: [
                    .font: labelFont, .foregroundColor: hoverIndex == i ? Theme.ink : Theme.ink3,
                ])
                let sz = t.size()
                let x = min(max(2, r.midX - sz.width / 2), bounds.width - sz.width - 2)
                t.draw(at: NSPoint(x: x, y: p.maxY + 6))
            }
        }

        // 悬停信息条
        if let i = hoverIndex, i >= 0, i < buckets.count {
            let b = buckets[i]
            let r = barRect(i)
            let text = "\(b.label) · \(b.total) 个文件 · \(Fmt.size(b.bytes))"
            let attr = NSAttributedString(string: text, attributes: [
                .font: Theme.sans(9.5, .medium), .foregroundColor: NSColor.white,
            ])
            let sz = attr.size()
            let w = sz.width + 14, h: CGFloat = 19
            var x = r.midX - w / 2
            x = min(max(p.minX, x), p.maxX - w)
            let box = NSRect(x: x, y: max(2, p.minY - h - 2), width: w, height: h)
            Theme.ink.withAlphaComponent(0.88).setFill()
            NSBezierPath(roundedRect: box, xRadius: 4, yRadius: 4).fill()
            attr.draw(at: NSPoint(x: box.minX + 7, y: box.minY + 3))
        }
    }

    // MARK: 交互

    private func index(at point: NSPoint) -> Int? {
        guard !buckets.isEmpty else { return nil }
        let p = plot
        guard point.x >= p.minX, point.x <= p.maxX else { return nil }
        let slot = slotWidth()
        let i = Int((point.x - p.minX) / slot)
        return (i >= 0 && i < buckets.count) ? i : nil
    }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        for t in trackingAreas { removeTrackingArea(t) }
        addTrackingArea(NSTrackingArea(rect: bounds,
                                       options: [.mouseMoved, .mouseEnteredAndExited, .activeInKeyWindow, .inVisibleRect],
                                       owner: self, userInfo: nil))
    }

    override func mouseMoved(with event: NSEvent) {
        let p = convert(event.locationInWindow, from: nil)
        let i = index(at: p)
        if i != hoverIndex {
            hoverIndex = i
            onHover?(i)
        }
    }

    override func mouseExited(with event: NSEvent) {
        hoverIndex = nil
        onHover?(nil)
    }

    override func mouseDown(with event: NSEvent) {
        let p = convert(event.locationInWindow, from: nil)
        if let i = index(at: p), i < buckets.count { onClick?(i) }
    }
}

final class TimelinePage: PageView, NSTableViewDataSource, NSTableViewDelegate {

    private let chart = TimelineChart()
    private let table = NSTableView()
    private let monthBtn = FlatButton("月", size: 10)
    private let weekBtn = FlatButton("周", size: 10)
    private let dayBtn = FlatButton("日", size: 10)
    private let playBtn = FlatButton("回放", icon: "play.fill", size: 10)
    private let note = lbl("", size: 9.5, color: Theme.ink3, mono: true)
    private var files: [FNode] = []
    private var pick: Int?
    private var playTimer: Timer?

    override init(atlas: Atlas) {
        super.init(atlas: atlas)
        wantsLayer = true
        layer?.backgroundColor = Theme.paper.cgColor
        build()
        reload()
    }

    deinit { playTimer?.invalidate() }

    required init?(coder: NSCoder) { fatalError() }

    private func build() {
        monthBtn.onClick = { [weak self] in self?.setUnit("month") }
        weekBtn.onClick = { [weak self] in self?.setUnit("week") }
        dayBtn.onClick = { [weak self] in self?.setUnit("day") }
        playBtn.onClick = { [weak self] in self?.play() }

        chart.onHover = { [weak self] i in
            guard let self else { return }
            if let i, i < self.atlas.timelineBuckets(unit: self.atlas.tlUnit).count {
                let b = self.atlas.timelineBuckets(unit: self.atlas.tlUnit)[i]
                self.note.stringValue = "\(b.label) · \(b.total) 个 · \(Fmt.size(b.bytes))"
            } else if self.pick == nil {
                self.note.stringValue = ""
            }
        }
        chart.onClick = { [weak self] i in
            guard let self else { return }
            let list = self.atlas.timelineBuckets(unit: self.atlas.tlUnit)
            guard i < list.count else { return }
            self.pick = (self.pick == i) ? nil : i
            self.applyFilter()
        }

        let bar = NSView()
        bar.translatesAutoresizingMaskIntoConstraints = false
        bar.wantsLayer = true
        bar.layer?.backgroundColor = Theme.paper.blended(withFraction: 0.5, of: .white)?.cgColor
        let hs = hstack([monthBtn, weekBtn, dayBtn, vhairline(), playBtn, note, spacer()], spacing: 6)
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
        table.columnAutoresizingStyle = .lastColumnOnlyAutoresizingStyle
        let c1 = NSTableColumn(identifier: .init("main"))
        c1.width = 600
        c1.resizingMask = .autoresizingMask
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

            chart.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 2),
            chart.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -14),
            chart.topAnchor.constraint(equalTo: bar.bottomAnchor, constant: 10),
            chart.heightAnchor.constraint(equalToConstant: 208),

            sc.leadingAnchor.constraint(equalTo: leadingAnchor),
            sc.trailingAnchor.constraint(equalTo: trailingAnchor),
            sc.topAnchor.constraint(equalTo: chart.bottomAnchor, constant: 10),
            sc.bottomAnchor.constraint(equalTo: bottomAnchor),
        ])
    }

    private func setUnit(_ u: String) {
        atlas.tlUnit = u
        pick = nil
        reload()
    }

    private func play() {
        playTimer?.invalidate()
        chart.progress = 0
        var step = 0
        let total = max(1, atlas.timelineBuckets(unit: atlas.tlUnit).count)
        let t = Timer(timeInterval: 0.055, repeats: true) { [weak self] timer in
            guard let self else { timer.invalidate(); return }
            step += 1
            self.chart.progress = min(1, CGFloat(step) / CGFloat(total))
            if step >= total {
                timer.invalidate()
                self.chart.progress = 1
            }
        }
        RunLoop.main.add(t, forMode: .common)
        playTimer = t
    }

    override func reload() {
        monthBtn.active = atlas.tlUnit == "month"
        weekBtn.active = atlas.tlUnit == "week"
        dayBtn.active = atlas.tlUnit == "day"
        chart.progress = 1
        chart.buckets = atlas.timelineBuckets(unit: atlas.tlUnit)
        pick = nil
        applyFilter()
    }

    private func applyFilter() {
        let all = atlas.files.sorted { ($0.mtime ?? .distantPast) > ($1.mtime ?? .distantPast) }
        if let i = pick, i < chart.buckets.count {
            let b = chart.buckets[i]
            files = b.files.sorted { ($0.mtime ?? .distantPast) > ($1.mtime ?? .distantPast) }
            note.stringValue = "\(b.label) · \(b.total) 个 · \(Fmt.size(b.bytes))"
        } else {
            files = Array(all.prefix(300))
            note.stringValue = ""
        }
        table.reloadData()
    }

    override func selectionChanged() {}

    func numberOfRows(in tableView: NSTableView) -> Int { files.count }

    func tableView(_ tableView: NSTableView, viewFor tableColumn: NSTableColumn?, row: Int) -> NSView? {
        guard row < files.count else { return nil }
        let f = files[row]
        let cell = NSTableCellView()
        let date = lbl(Fmt.date(f.mtime), size: 9.5, color: Theme.ink3, mono: true)
        date.widthAnchor.constraint(equalToConstant: 76).isActive = true
        let dot = Dot(color: ExtColor.of(f), size: 4)
        let path = lbl(f.path, size: 9.5, color: Theme.ink2, mono: true)
        path.lineBreakMode = .byTruncatingMiddle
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

    /// 实时状态，作为 B 侧的「当前」，只有一个快照时也能对比
    private var currentSnap: Snapshot {
        Snapshot(root: atlas.root, label: "当前（实时）", date: Date(),
                 files: atlas.stats.fileCount, dirs: atlas.stats.dirCount,
                 bytes: atlas.stats.totalBytes, edges: atlas.stats.extracted,
                 cycles: atlas.sccs.count)
    }

    // 只比同一个根目录的快照，别拿另一个项目的基线来充数
    private var options: [Snapshot] {
        atlas.snapshots.filter { $0.root == atlas.root } + [currentSnap]
    }

    override func reload() {
        let list = options
        aPopup.removeAllItems()
        bPopup.removeAllItems()
        for s in list {
            let t = s.label == "当前（实时）" ? s.label : "\(s.label) · \(Fmt.date(s.date))"
            aPopup.addItem(withTitle: t)
            bPopup.addItem(withTitle: t)
        }
        aPopup.selectItem(at: 0)
        bPopup.selectItem(at: max(0, list.count - 1))
        rebuild()
    }

    private func rebuild() {
        for v in body.arrangedSubviews { body.removeArrangedSubview(v); v.removeFromSuperview() }
        let snaps = atlas.snapshots
        let list = options

        if snaps.isEmpty || list.count < 2 {
            let box = FillStack(8)
            box.addArrangedSubview(lblWrap("还没有可对比的快照。", size: 11, color: Theme.ink2))
            box.addArrangedSubview(lblWrap("打开目录时会自动记一张基线；之后每次改动点「拍快照」，就能看到文件数、体积、引用、环的变化。",
                                           size: 10, color: Theme.ink3))
            let b = FlatButton("现在拍一张", size: 11) { [weak self] in
                self?.atlas.addSnapshot()
                self?.reload()
            }
            box.addArrangedSubview(b)
            body.addArrangedSubview(CardView(title: "快照对比", content: box))
            return
        }

        // 弹窗有可能在条目还没刷完时被选中（index 为 -1），这里兜一下默认值
        let pa = aPopup.indexOfSelectedItem
        let pb = bPopup.indexOfSelectedItem
        let ai = pa >= 0 ? min(pa, list.count - 1) : 0
        let bi = pb >= 0 ? min(pb, list.count - 1) : list.count - 1
        let a = list[ai]
        let b = list[bi]

        let cols = hstack([snapCard(a, "A · \(a.label)"), snapCard(b, "B · \(b.label)")], spacing: 8, align: .top)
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

        let snapList = FillStack(0)
        let mine = snaps.filter { $0.root == atlas.root }
        for s in mine.reversed() {
            let l = lbl(s.label, size: 10.5, weight: .medium, color: Theme.ink2)
            let d = lbl(Fmt.date(s.date), size: 9, color: Theme.ink3, mono: true)
            let info = lbl("\(s.files) 文件 · \(Fmt.size(s.bytes))", size: 9, color: Theme.ink3, mono: true)
            let h = hstack([l, d, spacer(), info], spacing: 8)
            h.edgeInsets = NSEdgeInsets(top: 4, left: 11, bottom: 4, right: 11)
            snapList.addArrangedSubview(h)
        }
        body.addArrangedSubview(CardView(title: "全部快照", trailing: "\(mine.count) 条", content: snapList))

        let hint = lbl("基线在打开目录时自动记录；改动文件后重新扫描并点「拍快照」，差异会立刻反映出来。",
                       size: 9.5, color: Theme.ink3)
        hint.lineBreakMode = .byWordWrapping
        hint.maximumNumberOfLines = 2
        body.addArrangedSubview(hint)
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
    private var raw = ""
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
            NSPasteboard.general.setString(self.raw, forType: .string)
            self.copyBtn.attributedTitle = NSAttributedString(string: "已复制", attributes: [
                .font: Theme.sans(10), .foregroundColor: Theme.green,
            ])
        }
        let export = FlatButton("导出", icon: "square.and.arrow.up", size: 10) { [weak self] in
            self?.export()
        }
        let hs = hstack([lbl("审计报告 · Markdown", size: 9.5, color: Theme.ink3, mono: true), spacer(), copyBtn, export], spacing: 6)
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
        tv.isRichText = true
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
        raw = report()
        textRef?.textStorage?.setAttributedString(Markdown.render(raw))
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
        if !atlas.churn.isEmpty {
            s += "## 改动热点\n\n"
            for (p, st) in atlas.churn.sorted(by: { $0.value.commits > $1.value.commits }).prefix(10) {
                s += "- `\(p)`：\(st.commits) 次提交，+\(st.insertions)/−\(st.deletions)，最近 \(Fmt.date(st.last))\n"
            }
            s += "\n"
        }

        s += "## 类型构成\n\n"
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
