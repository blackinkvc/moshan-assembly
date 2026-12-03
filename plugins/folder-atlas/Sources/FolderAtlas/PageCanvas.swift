import AppKit

// MARK: - 结构图画布

final class GraphCanvas: NSView {
    let engine: GraphEngine
    var onSelect: ((String?) -> Void)?
    var showLabels = true
    var atlas: Atlas?

    private var dragNode: Int?
    private var mouseDownAt: CGPoint = .zero
    private var panStart: CGPoint = .zero
    private var didDrag = false

    init(engine: GraphEngine) {
        self.engine = engine
        super.init(frame: .zero)
        translatesAutoresizingMaskIntoConstraints = false
        wantsLayer = true
        layer?.backgroundColor = Theme.paper.cgColor
    }

    required init?(coder: NSCoder) { fatalError() }

    override func layout() {
        super.layout()
        let changed = abs(engine.size.width - bounds.width) > 2 || abs(engine.size.height - bounds.height) > 2
        engine.size = bounds.size
        // 窗口或面板尺寸变化后重新贴合，避免图被裁掉
        if changed, engine.settled, !engine.nodes.isEmpty {
            DispatchQueue.main.async { [weak self] in
                self?.engine.fit()
                self?.needsDisplay = true
            }
        }
    }

    override func draw(_ dirtyRect: NSRect) {
        Theme.paper.setFill()
        bounds.fill()
        guard let ctx = NSGraphicsContext.current?.cgContext else { return }

        ctx.saveGState()
        ctx.translateBy(x: bounds.midX + engine.pan.x, y: bounds.midY + engine.pan.y)
        ctx.scaleBy(x: engine.zoom, y: engine.zoom)

        if ProcessInfo.processInfo.arguments.contains("--dump") {
            print("[canvas draw] bounds=\(Int(bounds.width))x\(Int(bounds.height)) nodes=\(engine.nodes.count) zoom=\(engine.zoom) first=\(engine.nodes.first.map { "\(Int($0.x)),\(Int($0.y))" } ?? "-")")
        }
        let sel = engine.nodes.firstIndex { $0.id == atlas?.selected }
        let softDim = !(atlas?.localMode ?? false) || engine.nodes.count > 80
        var neighbors = Set<Int>()
        if let s = sel {
            for l in engine.links {
                if l.s == s { neighbors.insert(l.t) }
                if l.t == s { neighbors.insert(l.s) }
            }
        }

        // 连线
        for l in engine.links {
            guard l.s < engine.nodes.count, l.t < engine.nodes.count else { continue }
            let a = engine.nodes[l.s], b = engine.nodes[l.t]
            let p = NSBezierPath()
            p.move(to: NSPoint(x: a.x, y: a.y))
            p.line(to: NSPoint(x: b.x, y: b.y))
            var alpha: CGFloat = l.contains ? 0.13 : (l.inferred ? 0.10 : 0.20)
            if let s = sel {
                alpha = (l.s == s || l.t == s) ? 0.55 : 0.05
            }
            (l.inferred ? Theme.ink3 : Theme.ink2).withAlphaComponent(alpha).setStroke()
            p.lineWidth = l.contains ? 0.7 : 1
            p.stroke()
        }

        // 节点
        for (i, n) in engine.nodes.enumerated() {
            let dim = softDim ? (sel.map { !(i == $0 || neighbors.contains(i)) } ?? false) : false
            var r = NSRect(x: n.x - n.r, y: n.y - n.r, width: n.r * 2, height: n.r * 2)
            if n.root { r = r.insetBy(dx: -2, dy: -2) }
            let p = NSBezierPath(ovalIn: r)
            n.color.withAlphaComponent(dim ? 0.18 : 0.9).setFill()
            p.fill()
            if i == sel {
                Theme.ink.setStroke(); p.lineWidth = 1.6; p.stroke()
            } else if n.root {
                Theme.ink2.withAlphaComponent(0.5).setStroke(); p.lineWidth = 1; p.stroke()
            }
        }

        // 标签：重要节点优先，矩形避让
        if showLabels && engine.zoom > 0.45 {
            var occupied: [NSRect] = []
            let order = engine.nodes.indices.sorted { a, b in
                let na = engine.nodes[a], nb = engine.nodes[b]
                let wa = (a == sel ? 1e6 : 0) + na.r * 100 + Double(na.deg)
                let wb = (b == sel ? 1e6 : 0) + nb.r * 100 + Double(nb.deg)
                return wb > wa
            }
            for i in order {
                let n = engine.nodes[i]
                if n.deg == 0 && i != sel { continue }
                if softDim, let s = sel, i != s, !neighbors.contains(i) { continue }
                let fs: CGFloat = n.r > 12 ? 10.5 : 9
                let maxChars = 22
                let text = n.label.count > maxChars ? String(n.label.prefix(maxChars - 1)) + "…" : n.label
                let w = CGFloat(text.count) * fs * 0.62 + 4
                let rect = NSRect(x: n.x - Double(w) / 2, y: n.y - n.r - 2.5 - Double(fs) - 2,
                                  width: w, height: fs + 2)
                if occupied.contains(where: { $0.intersects(rect) }) { continue }
                occupied.append(rect)
                Theme.paper.withAlphaComponent(0.84).setFill()
                NSBezierPath(roundedRect: rect, xRadius: 2, yRadius: 2).fill()
                let attr = NSAttributedString(string: text, attributes: [
                    .font: Theme.sans(fs, i == sel ? .semibold : .regular),
                    .foregroundColor: i == sel ? Theme.ink : Theme.ink2,
                ])
                attr.draw(at: NSPoint(x: rect.minX + 2, y: rect.minY + 1))
            }
        }

        ctx.restoreGState()
    }

    private func toGraph(_ p: NSPoint) -> CGPoint {
        CGPoint(x: (p.x - bounds.midX - engine.pan.x) / engine.zoom,
                y: (p.y - bounds.midY - engine.pan.y) / engine.zoom)
    }

    override func mouseDown(with event: NSEvent) {
        let p = convert(event.locationInWindow, from: nil)
        mouseDownAt = p
        panStart = engine.pan
        didDrag = false
        engine.stop()
        dragNode = engine.hit(toGraph(p))
    }

    override func mouseDragged(with event: NSEvent) {
        let p = convert(event.locationInWindow, from: nil)
        let dx = p.x - mouseDownAt.x, dy = p.y - mouseDownAt.y
        if abs(dx) + abs(dy) > 3 { didDrag = true }

        if let idx = dragNode, idx < engine.nodes.count {
            let gp = toGraph(p)
            engine.nodes[idx].x = Double(gp.x)
            engine.nodes[idx].y = Double(gp.y)
            engine.nodes[idx].vx = 0
            engine.nodes[idx].vy = 0
        } else {
            engine.pan = CGPoint(x: panStart.x + dx, y: panStart.y + dy)
        }
        needsDisplay = true
    }

    override func mouseUp(with event: NSEvent) {
        let p = convert(event.locationInWindow, from: nil)
        if !didDrag {
            let gp = toGraph(p)
            if let i = engine.hit(gp) {
                onSelect?(engine.nodes[i].id)
            } else {
                onSelect?(nil)
            }
        }
        dragNode = nil
    }

    override func scrollWheel(with event: NSEvent) {
        let factor = 1 + event.scrollingDeltaY * 0.006
        engine.zoom = min(3.5, max(0.25, engine.zoom * factor))
        needsDisplay = true
    }
}

// MARK: - 结构图页

final class GraphPage: PageView {

    private let engine = GraphEngine()
    private var canvas: GraphCanvas!
    private var side: NSView!
    private var toolbarButtons: [String: FlatButton] = [:]

    override init(atlas: Atlas) {
        super.init(atlas: atlas)
        wantsLayer = true
        layer?.backgroundColor = Theme.paper.cgColor
        build()
        engine.onTick = { [weak self] in
            self?.canvas.needsDisplay = true
            if self?.engine.settled == true { self?.rebuildSide() }
        }
        reconfigure()
    }

    required init?(coder: NSCoder) { fatalError() }

    private func build() {
        canvas = GraphCanvas(engine: engine)
        canvas.atlas = atlas
        canvas.onSelect = { [weak self] p in self?.atlas.selected = p }
        canvas.showLabels = atlas.showLabels

        let bar = NSView()
        bar.translatesAutoresizingMaskIntoConstraints = false
        bar.wantsLayer = true
        bar.layer?.backgroundColor = Theme.paper.blended(withFraction: 0.5, of: .white)?.cgColor

        var items: [NSView] = []
        let fileBtn = FlatButton("文件依赖", size: 11) { [weak self] in
            guard let self else { return }
            self.atlas.graphMode = .file
            self.atlas.colorMode = "kind"
            self.reconfigure()
        }
        let modBtn = FlatButton("模块图", size: 11) { [weak self] in
            guard let self else { return }
            self.atlas.graphMode = .module
            self.atlas.colorMode = "community"
            self.reconfigure()
        }
        toolbarButtons["file"] = fileBtn
        toolbarButtons["module"] = modBtn
        items.append(fileBtn)
        items.append(modBtn)
        items.append(vhairline())

        for (k, t) in [("kind", "类型"), ("community", "社区"), ("risk", "风险")] {
            let b = FlatButton(t, size: 10) { [weak self] in
                guard let self else { return }
                self.atlas.colorMode = k
                self.engine.applyColors(atlas: self.atlas, mode: k)
                for (kk, bb) in self.toolbarButtons where ["kind", "community", "risk"].contains(kk) {
                    bb.active = kk == k
                }
                self.rebuildSide()
            }
            toolbarButtons[k] = b
            items.append(b)
        }
        items.append(vhairline())

        let labelsBtn = FlatButton("标签", size: 10)
        labelsBtn.onClick = { [weak self, weak labelsBtn] in
            guard let self else { return }
            self.atlas.showLabels.toggle()
            self.canvas.showLabels = self.atlas.showLabels
            labelsBtn?.active = self.atlas.showLabels
            self.canvas.needsDisplay = true
        }
        let hideBtn = FlatButton("隐藏孤立", size: 10)
        hideBtn.onClick = { [weak self, weak hideBtn] in
            guard let self else { return }
            self.atlas.hideIsolated.toggle()
            hideBtn?.active = self.atlas.hideIsolated
            self.reconfigure()
        }
        let infBtn = FlatButton("推断边", size: 10)
        infBtn.onClick = { [weak self, weak infBtn] in
            guard let self else { return }
            self.atlas.showInferred.toggle()
            infBtn?.active = self.atlas.showInferred
            self.reconfigure()
        }
        let localBtn = FlatButton("局部 2 跳", size: 10)
        localBtn.onClick = { [weak self, weak localBtn] in
            guard let self else { return }
            if self.atlas.selected == nil { return }
            self.atlas.localMode.toggle()
            localBtn?.active = self.atlas.localMode
            self.reconfigure()
        }
        localBtn.active = atlas.localMode
        labelsBtn.active = atlas.showLabels
        hideBtn.active = atlas.hideIsolated
        infBtn.active = atlas.showInferred
        items.append(localBtn)
        items.append(labelsBtn)
        items.append(hideBtn)
        items.append(infBtn)
        items.append(spacer())

        let fitBtn = FlatButton("适配", icon: "arrow.up.left.and.arrow.down.right", size: 10) { [weak self] in
            self?.engine.fit()
            self?.canvas.needsDisplay = true
        }
        items.append(fitBtn)

        let hs = hstack(items, spacing: 6)
        bar.addSubview(hs)
        NSLayoutConstraint.activate([
            hs.leadingAnchor.constraint(equalTo: bar.leadingAnchor, constant: 12),
            hs.trailingAnchor.constraint(equalTo: bar.trailingAnchor, constant: -12),
            hs.centerYAnchor.constraint(equalTo: bar.centerYAnchor),
            bar.heightAnchor.constraint(equalToConstant: 32),
        ])

        side = NSView()
        side.translatesAutoresizingMaskIntoConstraints = false
        side.wantsLayer = true
        side.layer?.backgroundColor = Theme.panel.cgColor

        addSubview(bar)
        addSubview(canvas)
        addSubview(vhairline())
        addSubview(side)

        NSLayoutConstraint.activate([
            bar.leadingAnchor.constraint(equalTo: leadingAnchor),
            bar.trailingAnchor.constraint(equalTo: trailingAnchor),
            bar.topAnchor.constraint(equalTo: topAnchor),

            canvas.leadingAnchor.constraint(equalTo: leadingAnchor),
            canvas.topAnchor.constraint(equalTo: bar.bottomAnchor),
            canvas.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -3),
            canvas.trailingAnchor.constraint(equalTo: side.leadingAnchor, constant: -1),

            side.trailingAnchor.constraint(equalTo: trailingAnchor),
            side.topAnchor.constraint(equalTo: bar.bottomAnchor),
            side.bottomAnchor.constraint(equalTo: bottomAnchor),
            side.widthAnchor.constraint(equalToConstant: 250),
        ])
    }

    private func reconfigure() {
        toolbarButtons["file"]?.active = atlas.graphMode == .file
        toolbarButtons["module"]?.active = atlas.graphMode == .module
        for (k, b) in toolbarButtons where ["kind", "community", "risk"].contains(k) {
            b.active = atlas.colorMode == k
        }
        let focus = (atlas.localMode && atlas.graphMode == .file) ? atlas.selected : nil
        engine.configure(atlas: atlas, mode: atlas.graphMode,
                         showInferred: atlas.showInferred, hideIsolated: atlas.hideIsolated,
                         focus: focus, hops: focus == nil ? 0 : 2)
        canvas.needsDisplay = true
        rebuildSide()
    }

    override func reload() {
        reconfigure()
    }

    override func selectionChanged() {
        canvas.needsDisplay = true
        if atlas.localMode && atlas.graphMode == .file { reconfigure() } else { rebuildSide() }
    }

    private func rebuildSide() {
        for v in side.subviews { v.removeFromSuperview() }
        let stack = FillStack(8)
        stack.translatesAutoresizingMaskIntoConstraints = false

        stack.addArrangedSubview(lbl("\(engine.nodes.count) 节点 · \(engine.links.count) 边",
                                     size: 9.5, color: Theme.ink3, mono: true))

        if !atlas.sccs.isEmpty {
            stack.addArrangedSubview(lbl("循环依赖", size: 10, weight: .semibold, color: Theme.red))
            for (i, comp) in atlas.sccs.prefix(5).enumerated() {
                let box = FillStack(1)
                box.addArrangedSubview(lbl("#\(i + 1) · \(comp.count) 个文件", size: 9.5, weight: .medium, color: Theme.ink2))
                for p in comp.prefix(3) {
                    let b = FlatButton("· " + P.base(p), size: 8.5) { [weak self] in self?.atlas.selected = p }
                    b.alignment = .left
                    box.addArrangedSubview(b)
                    b.widthAnchor.constraint(equalTo: box.widthAnchor).isActive = true
                }
                if comp.count > 3 {
                    box.addArrangedSubview(lbl("… 另 \(comp.count - 3) 个", size: 8, color: Theme.ink3, mono: true))
                }
                let wrap = NSView()
                wrap.translatesAutoresizingMaskIntoConstraints = false
                wrap.wantsLayer = true
                wrap.layer?.backgroundColor = Theme.red.withAlphaComponent(0.05).cgColor
                wrap.layer?.cornerRadius = 5
                box.translatesAutoresizingMaskIntoConstraints = false
                wrap.addSubview(box)
                NSLayoutConstraint.activate([
                    box.leadingAnchor.constraint(equalTo: wrap.leadingAnchor, constant: 6),
                    box.trailingAnchor.constraint(equalTo: wrap.trailingAnchor, constant: -6),
                    box.topAnchor.constraint(equalTo: wrap.topAnchor, constant: 5),
                    box.bottomAnchor.constraint(equalTo: wrap.bottomAnchor, constant: -5),
                ])
                stack.addArrangedSubview(wrap)
            }
        } else {
            stack.addArrangedSubview(lbl("没有循环依赖", size: 10, color: Theme.green))
        }

        let hubSource: [(name: String, path: String, degree: Int)] = atlas.localMode
            ? engine.nodes.sorted { $0.deg > $1.deg }.prefix(6).map { (($0.label), $0.id, $0.deg) }
            : atlas.stats.hubs.prefix(6).map { ($0.node.name, $0.node.path, $0.degree) }
        if !hubSource.isEmpty {
            stack.addArrangedSubview(hairline())
            stack.addArrangedSubview(lbl(atlas.localMode ? "邻域枢纽" : "枢纽 Top 6",
                                         size: 10, weight: .semibold, color: Theme.ink3))
            let topDeg = max(1, hubSource.first?.degree ?? 1)
            for h in hubSource {
                let row = HoverRow()
                let name = lbl(h.name, size: 9.5, color: Theme.ink2, mono: true)
                name.lineBreakMode = .byTruncatingMiddle
                name.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
                let deg = lbl("\(h.degree)", size: 9, color: Theme.ink3, mono: true)
                deg.widthAnchor.constraint(equalToConstant: 18).isActive = true
                deg.alignment = .right
                let bar = BarView(height: 3)
                bar.ratio = Double(h.degree) / Double(topDeg)
                bar.color = Theme.blue.withAlphaComponent(0.55)
                bar.widthAnchor.constraint(equalToConstant: 34).isActive = true
                let hs = hstack([name, spacer(), bar, deg], spacing: 5)
                hs.translatesAutoresizingMaskIntoConstraints = false
                row.addSubview(hs)
                NSLayoutConstraint.activate([
                    hs.leadingAnchor.constraint(equalTo: row.leadingAnchor, constant: 4),
                    hs.trailingAnchor.constraint(equalTo: row.trailingAnchor, constant: -4),
                    hs.topAnchor.constraint(equalTo: row.topAnchor, constant: 2),
                    hs.bottomAnchor.constraint(equalTo: row.bottomAnchor, constant: -2),
                ])
                row.onClick = { [weak self] in self?.atlas.selected = h.path }
                stack.addArrangedSubview(row)
                row.widthAnchor.constraint(equalTo: stack.widthAnchor).isActive = true
            }
        }

        stack.addArrangedSubview(hairline())
        stack.addArrangedSubview(lbl("图例", size: 10, weight: .semibold, color: Theme.ink3))

        func legend(_ t: String, _ c: NSColor) {
            stack.addArrangedSubview(hstack([Dot(color: c, size: 6), lbl(t, size: 9.5, color: Theme.ink2), spacer()], spacing: 5))
        }
        if atlas.colorMode == "risk" {
            legend("循环内", Theme.red)
            legend("孤立代码", Theme.grey)
            legend("其余", Theme.green)
        } else if atlas.colorMode == "community" {
            for c in atlas.commList.prefix(8) {
                legend(c.dominantDir.isEmpty ? "混合 / #\(c.id)" : P.base(c.dominantDir), c.color)
            }
        } else {
            for k in FileKind.allCases { legend(k.label, k.color) }
        }

        if let n = engine.nodes.first(where: { $0.id == atlas.selected }) {
            stack.addArrangedSubview(hairline())
            stack.addArrangedSubview(lbl("选中", size: 10, weight: .semibold, color: Theme.ink3))
            stack.addArrangedSubview(lblWrap(n.label, size: 9.5, color: Theme.ink))
            stack.addArrangedSubview(lbl("度 \(n.deg) · \(Fmt.size(Int(n.size)))", size: 9, color: Theme.ink3, mono: true))
        }

        let doc = FlippedView()
        let pad = padded(stack, 10, 10, 12, 10)
        doc.addSubview(pad)
        NSLayoutConstraint.activate([
            pad.leadingAnchor.constraint(equalTo: doc.leadingAnchor),
            pad.trailingAnchor.constraint(equalTo: doc.trailingAnchor),
            pad.topAnchor.constraint(equalTo: doc.topAnchor),
            pad.bottomAnchor.constraint(equalTo: doc.bottomAnchor),
        ])
        let sc = scrollWrap(doc)
        side.addSubview(sc)
        NSLayoutConstraint.activate([
            sc.leadingAnchor.constraint(equalTo: side.leadingAnchor),
            sc.trailingAnchor.constraint(equalTo: side.trailingAnchor),
            sc.topAnchor.constraint(equalTo: side.topAnchor),
            sc.bottomAnchor.constraint(equalTo: side.bottomAnchor),
        ])
    }
}

// MARK: - 体量地图画布

final class TreemapCanvas: NSView {
    var provider: ((CGSize) -> [Tile])?
    var tiles: [Tile] = []
    var showLabels = true
    var onSelect: ((Tile) -> Void)?
    var onDrill: ((Tile) -> Void)?
    var dominant: ((String) -> NSColor)?
    var sizeText: ((Tile) -> String)?

    private var lastSize: CGSize = .zero

    override var isFlipped: Bool { true }

    init() {
        super.init(frame: .zero)
        translatesAutoresizingMaskIntoConstraints = false
        wantsLayer = true
        layer?.backgroundColor = Theme.paper.cgColor
    }

    required init?(coder: NSCoder) { fatalError() }

    func recompute() {
        guard bounds.width > 4, bounds.height > 4, let p = provider else { return }
        tiles = p(bounds.size)
        lastSize = bounds.size
        needsDisplay = true
    }

    override func layout() {
        super.layout()
        if abs(bounds.width - lastSize.width) > 1 || abs(bounds.height - lastSize.height) > 1 {
            recompute()
        }
    }

    override func draw(_ dirtyRect: NSRect) {
        Theme.paper.setFill()
        bounds.fill()
        for t in tiles {
            let r = t.rect
            guard r.width > 0.8, r.height > 0.8 else { continue }
            let dc = dominant?(t.node.path) ?? Theme.grey
            let isDir = t.node.isDir
            let fill = isDir ? dc.withAlphaComponent(t.level == 0 ? 0.10 : 0.16) : ExtColor.of(t.node).withAlphaComponent(0.92)
            let stroke = isDir ? dc.withAlphaComponent(t.level == 0 ? 0.38 : 0.5) : NSColor.white.withAlphaComponent(0.5)
            let path = NSBezierPath(roundedRect: r.insetBy(dx: 0.5, dy: 0.5), xRadius: 2.5, yRadius: 2.5)
            fill.setFill(); path.fill()
            stroke.setStroke(); path.lineWidth = 1; path.stroke()

            // 一级目录：左侧一个小色标 + 顶部细线，比整条色带干净
            if isDir && t.level == 0 && r.height > 26 && r.width > 40 {
                dc.withAlphaComponent(0.75).setFill()
                NSBezierPath(roundedRect: NSRect(x: r.minX + 4, y: r.minY + 6, width: 3, height: 9),
                             xRadius: 1.5, yRadius: 1.5).fill()
            }

            guard showLabels, r.width > 34, r.height > 14 else { continue }
            let fs: CGFloat = t.level == 0 ? 9.5 : 9
            let maxChars = Int((r.width - 8) / (fs * 0.62))
            guard maxChars > 1 else { continue }
            let text = t.node.name.count > maxChars
                ? String(t.node.name.prefix(maxChars - 1)) + "…" : t.node.name
            let color: NSColor = isDir
                ? dc.blended(withFraction: 0.32, of: .black) ?? dc
                : .white
            let tx = r.minX + (t.level == 0 ? 11 : 4)
            NSAttributedString(string: text, attributes: [
                .font: Theme.sans(fs, t.level == 0 ? .semibold : .medium),
                .foregroundColor: color,
            ]).draw(at: NSPoint(x: tx, y: r.minY + (t.level == 0 ? 4 : 3)))

            if !isDir, r.height > 32, r.width > 66 {
                NSAttributedString(string: Fmt.size(t.node.size), attributes: [
                    .font: Theme.mono(8), .foregroundColor: NSColor.white.withAlphaComponent(0.72),
                ]).draw(at: NSPoint(x: r.minX + 4, y: r.minY + 16))
            }
        }
    }

    private func hit(_ p: NSPoint) -> Tile? {
        tiles.filter { $0.rect.contains(p) }
            .min { $0.rect.width * $0.rect.height < $1.rect.width * $1.rect.height }
    }

    override func mouseDown(with event: NSEvent) {
        let p = convert(event.locationInWindow, from: nil)
        guard let t = hit(p) else { return }
        if event.clickCount >= 2 {
            onDrill?(t)
        } else {
            onSelect?(t)
        }
    }
}

// MARK: - 体量地图页

final class SizePage: PageView {

    private var canvas: TreemapCanvas!
    private var crumbs = NSStackView()
    private var side: NSView!
    private var sizeBtn: FlatButton!
    private var countBtn: FlatButton!
    private var labelBtn: FlatButton!

    private var base: String {
        let fp = atlas.filterPath
        var b = atlas.tmPath.isEmpty ? (fp ?? atlas.root) : atlas.tmPath
        if let fp, !P.isIn(b, fp) { b = fp }
        return b
    }

    override init(atlas: Atlas) {
        super.init(atlas: atlas)
        wantsLayer = true
        layer?.backgroundColor = Theme.paper.cgColor
        build()
        reload()
    }

    required init?(coder: NSCoder) { fatalError() }

    private func build() {
        canvas = TreemapCanvas()
        canvas.dominant = { [weak self] p in self?.atlas.dominantColor(p) ?? Theme.grey }
        canvas.provider = { [weak self] size in
            guard let self else { return [] }
            return Treemap.layout(atlas: self.atlas, base: self.base, size: size, mode: self.atlas.tmMode)
        }
        canvas.onSelect = { [weak self] t in
            self?.atlas.selected = t.node.path
            self?.rebuildSide()
        }
        canvas.onDrill = { [weak self] t in
            guard let self, t.node.isDir else { return }
            self.atlas.tmPath = t.node.path
            self.atlas.selected = t.node.path
            self.canvas.recompute()
            self.rebuildCrumbs()
            self.rebuildSide()
        }

        let bar = NSView()
        bar.translatesAutoresizingMaskIntoConstraints = false
        bar.wantsLayer = true
        bar.layer?.backgroundColor = Theme.paper.blended(withFraction: 0.5, of: .white)?.cgColor

        crumbs.orientation = .horizontal
        crumbs.spacing = 3
        crumbs.alignment = .centerY

        sizeBtn = FlatButton("体积", size: 10) { [weak self] in
            self?.atlas.tmMode = "size"
            self?.syncButtons()
            self?.canvas.recompute()
        }
        countBtn = FlatButton("文件数", size: 10) { [weak self] in
            self?.atlas.tmMode = "count"
            self?.syncButtons()
            self?.canvas.recompute()
        }
        labelBtn = FlatButton("标签", size: 10) { [weak self] in
            guard let self else { return }
            self.canvas.showLabels.toggle()
            self.labelBtn.active = self.canvas.showLabels
            self.canvas.needsDisplay = true
        }
        let up = FlatButton("上级", icon: "arrow.up.left", size: 10) { [weak self] in
            guard let self else { return }
            let parent = P.parent(self.base, root: self.atlas.root) ?? self.atlas.root
            self.atlas.tmPath = (parent == self.atlas.root) ? "" : parent
            self.canvas.recompute()
            self.rebuildCrumbs()
            self.rebuildSide()
        }

        let hs = hstack([crumbs, spacer(), sizeBtn, countBtn, labelBtn, up], spacing: 6)
        bar.addSubview(hs)
        NSLayoutConstraint.activate([
            hs.leadingAnchor.constraint(equalTo: bar.leadingAnchor, constant: 12),
            hs.trailingAnchor.constraint(equalTo: bar.trailingAnchor, constant: -12),
            hs.centerYAnchor.constraint(equalTo: bar.centerYAnchor),
            bar.heightAnchor.constraint(equalToConstant: 32),
        ])

        side = NSView()
        side.translatesAutoresizingMaskIntoConstraints = false
        side.wantsLayer = true
        side.layer?.backgroundColor = Theme.panel.cgColor

        addSubview(bar)
        addSubview(canvas)
        addSubview(vhairline())
        addSubview(side)
        NSLayoutConstraint.activate([
            bar.leadingAnchor.constraint(equalTo: leadingAnchor),
            bar.trailingAnchor.constraint(equalTo: trailingAnchor),
            bar.topAnchor.constraint(equalTo: topAnchor),

            canvas.leadingAnchor.constraint(equalTo: leadingAnchor),
            canvas.topAnchor.constraint(equalTo: bar.bottomAnchor),
            canvas.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -3),
            canvas.trailingAnchor.constraint(equalTo: side.leadingAnchor, constant: -1),

            side.trailingAnchor.constraint(equalTo: trailingAnchor),
            side.topAnchor.constraint(equalTo: bar.bottomAnchor),
            side.bottomAnchor.constraint(equalTo: bottomAnchor),
            side.widthAnchor.constraint(equalToConstant: 208),
        ])

        syncButtons()
        rebuildCrumbs()
    }

    private func syncButtons() {
        sizeBtn.active = atlas.tmMode == "size"
        countBtn.active = atlas.tmMode == "count"
        labelBtn.active = canvas.showLabels
    }

    private func rebuildCrumbs() {
        for v in crumbs.arrangedSubviews { crumbs.removeArrangedSubview(v); v.removeFromSuperview() }
        let segs = base.split(separator: "/")
        for i in segs.indices {
            let path = segs.prefix(i + 1).joined(separator: "/")
            let b = FlatButton(String(segs[i]), size: 9.5) { [weak self] in
                guard let self else { return }
                self.atlas.tmPath = (path == self.atlas.root) ? "" : path
                self.canvas.recompute()
                self.rebuildCrumbs()
                self.rebuildSide()
            }
            b.active = i == segs.count - 1
            crumbs.addArrangedSubview(b)
            if i < segs.count - 1 {
                crumbs.addArrangedSubview(lbl("/", size: 9, color: Theme.ink3, mono: true))
            }
        }
    }

    override func reload() {
        canvas.recompute()
        rebuildCrumbs()
        rebuildSide()
        syncButtons()
    }

    override func selectionChanged() {
        rebuildSide()
    }

    private func rebuildSide() {
        for v in side.subviews { v.removeFromSuperview() }
        let n = atlas.node(atlas.selected) ?? atlas.node(base)
        let stack = FillStack(6)
        stack.translatesAutoresizingMaskIntoConstraints = false

        if let n {
            stack.addArrangedSubview(lblWrap(n.name, size: 11, color: Theme.ink))
            stack.addArrangedSubview(lbl(n.path, size: 8.5, color: Theme.ink3, mono: true))
            func kv(_ k: String, _ v: String) {
                stack.addArrangedSubview(hstack([lbl(k, size: 9.5, color: Theme.ink3), spacer(),
                                                 lbl(v, size: 9, color: Theme.ink2, mono: true)], spacing: 4))
            }
            kv("体积", Fmt.size(n.size))
            kv("占比", String(format: "%.1f%%", atlas.stats.totalBytes > 0
                              ? Double(n.size) / Double(atlas.stats.totalBytes) * 100 : 0))
            if n.isDir { kv("文件", "\(n.count)") }
            kv("修改", Fmt.date(n.mtime))
            kv("出/入", "\(atlas.outNb[n.path]?.count ?? 0)/\(atlas.inNb[n.path]?.count ?? 0)")
            if !n.isDir, let c = atlas.communities[n.path] {
                stack.addArrangedSubview(hstack([Dot(color: Theme.commColors[c % 8], size: 5),
                                                 lbl("社区 #\(c)", size: 9, color: Theme.ink3), spacer()], spacing: 4))
            }
            stack.addArrangedSubview(hairline())
            let siblings: [FNode] = n.path == atlas.root
                ? Array(atlas.children(of: n.path).prefix(8))
                : Array(atlas.children(of: P.dirOf(n.path)).prefix(8))
            if !siblings.isEmpty {
                stack.addArrangedSubview(lbl(n.path == atlas.root ? "一级目录" : "同级对比",
                                             size: 9.5, weight: .semibold, color: Theme.ink3))
            }
            for s in siblings {
                stack.addArrangedSubview(hstack([lbl(s.name, size: 8.5, color: Theme.ink2, mono: true), spacer(),
                                                 lbl(Fmt.size(s.size), size: 8.5, color: Theme.ink3, mono: true)], spacing: 4))
            }
        }

        let doc = FlippedView()
        let pad = padded(stack, 10, 10, 12, 10)
        doc.addSubview(pad)
        NSLayoutConstraint.activate([
            pad.leadingAnchor.constraint(equalTo: doc.leadingAnchor),
            pad.trailingAnchor.constraint(equalTo: doc.trailingAnchor),
            pad.topAnchor.constraint(equalTo: doc.topAnchor),
            pad.bottomAnchor.constraint(equalTo: doc.bottomAnchor),
        ])
        let sc = scrollWrap(doc)
        side.addSubview(sc)
        NSLayoutConstraint.activate([
            sc.leadingAnchor.constraint(equalTo: side.leadingAnchor),
            sc.trailingAnchor.constraint(equalTo: side.trailingAnchor),
            sc.topAnchor.constraint(equalTo: side.topAnchor),
            sc.bottomAnchor.constraint(equalTo: side.bottomAnchor),
        ])
    }
}
