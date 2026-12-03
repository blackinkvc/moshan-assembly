import AppKit

/// 分层规则编辑器（sheet）。
/// 规则语义很朴素：A 目录里的文件引用 B 目录里的文件，就算一条违规。
final class RulesSheet: NSObject {

    private let atlas: Atlas
    private var window: NSWindow?
    private let rowsStack = FillStack(6)
    private var rows: [RuleRow] = []

    init(atlas: Atlas) {
        self.atlas = atlas
        super.init()
    }

    func present(in parent: NSWindow?) {
        guard let parent, window == nil else { return }

        let w = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 680, height: 372),
                         styleMask: [.titled], backing: .buffered, defer: false)
        w.title = "分层规则"
        w.isReleasedWhenClosed = false

        let title = lbl("分层规则", size: 15, weight: .semibold)
        let hint = lblWrap("规则按路径段匹配：「源目录段 → 目标目录段」。例如 views → data 表示 views 下的文件不得引用 data 下的文件。改完立即重算违规，不用重新扫描。",
                           size: 10, color: Theme.ink3)

        let doc = FlippedView()
        doc.translatesAutoresizingMaskIntoConstraints = false
        rowsStack.translatesAutoresizingMaskIntoConstraints = false
        doc.addSubview(rowsStack)
        NSLayoutConstraint.activate([
            rowsStack.leadingAnchor.constraint(equalTo: doc.leadingAnchor),
            rowsStack.trailingAnchor.constraint(equalTo: doc.trailingAnchor),
            rowsStack.topAnchor.constraint(equalTo: doc.topAnchor),
            rowsStack.bottomAnchor.constraint(equalTo: doc.bottomAnchor),
        ])

        let scroll = NSScrollView()
        scroll.translatesAutoresizingMaskIntoConstraints = false
        scroll.hasVerticalScroller = true
        scroll.autohidesScrollers = true
        scroll.drawsBackground = false
        scroll.borderType = .noBorder
        scroll.documentView = doc
        doc.widthAnchor.constraint(equalTo: scroll.contentView.widthAnchor).isActive = true

        let add = FlatButton("新增规则", icon: "plus", size: 10.5) { [weak self] in
            self?.appendRow(Rule(name: "新规则", from: "", to: ""))
        }
        let reset = FlatButton("恢复默认", size: 10.5) { [weak self] in
            guard let self else { return }
            self.load(Atlas.defaultRules)
        }
        let cancel = FlatButton("取消", size: 10.5) { [weak self] in self?.close() }
        let save = FlatButton("保存并重算", size: 10.5) { [weak self] in self?.save() }
        save.active = true

        let footer = hstack([add, reset, spacer(), cancel, save], spacing: 8)
        footer.translatesAutoresizingMaskIntoConstraints = false

        let root = NSView()
        root.wantsLayer = true
        root.layer?.backgroundColor = Theme.paper.cgColor
        for v in [title, hint, scroll, footer] as [NSView] {
            v.translatesAutoresizingMaskIntoConstraints = false
            root.addSubview(v)
        }
        NSLayoutConstraint.activate([
            title.leadingAnchor.constraint(equalTo: root.leadingAnchor, constant: 20),
            title.topAnchor.constraint(equalTo: root.topAnchor, constant: 18),

            hint.leadingAnchor.constraint(equalTo: root.leadingAnchor, constant: 20),
            hint.trailingAnchor.constraint(equalTo: root.trailingAnchor, constant: -20),
            hint.topAnchor.constraint(equalTo: title.bottomAnchor, constant: 6),

            scroll.leadingAnchor.constraint(equalTo: root.leadingAnchor, constant: 14),
            scroll.trailingAnchor.constraint(equalTo: root.trailingAnchor, constant: -14),
            scroll.topAnchor.constraint(equalTo: hint.bottomAnchor, constant: 12),
            scroll.bottomAnchor.constraint(equalTo: footer.topAnchor, constant: -10),

            footer.leadingAnchor.constraint(equalTo: root.leadingAnchor, constant: 20),
            footer.trailingAnchor.constraint(equalTo: root.trailingAnchor, constant: -20),
            footer.bottomAnchor.constraint(equalTo: root.bottomAnchor, constant: -16),
            footer.heightAnchor.constraint(equalToConstant: 24),
        ])

        w.contentView = root
        window = w
        load(atlas.rules)
        // 自检：直接把 sheet 内容渲成 PNG，省得为了一张截图去点界面
        if let i = CommandLine.arguments.firstIndex(of: "--sheet-shot"), i + 1 < CommandLine.arguments.count {
            root.layoutSubtreeIfNeeded()
            if let rep = root.bitmapImageRepForCachingDisplay(in: root.bounds) {
                root.cacheDisplay(in: root.bounds, to: rep)
                if let data = rep.representation(using: .png, properties: [:]) {
                    try? data.write(to: URL(fileURLWithPath: CommandLine.arguments[i + 1]))
                    print("sheet-shot:\(CommandLine.arguments[i + 1]) \(Int(root.bounds.width))x\(Int(root.bounds.height))")
                    DispatchQueue.main.async { NSApp.terminate(nil) }
                }
            }
            return
        }
        load(atlas.rules)
        parent.beginSheet(w)
    }

    private func load(_ list: [Rule]) {
        for r in rows { r.removeFromSuperview() }
        rows.removeAll()
        rowsStack.arrangedSubviews.forEach { rowsStack.removeArrangedSubview($0); $0.removeFromSuperview() }
        for r in list { appendRow(r) }
    }

    private func appendRow(_ rule: Rule) {
        let row = RuleRow(rule: rule)
        rows.append(row)
        row.onDelete = { [weak self, weak row] in
            guard let self, let row else { return }
            self.rows.removeAll { $0 === row }
            self.rowsStack.removeArrangedSubview(row)
            row.removeFromSuperview()
        }
        rowsStack.addArrangedSubview(row)
        row.widthAnchor.constraint(equalTo: rowsStack.widthAnchor).isActive = true
    }

    private func save() {
        let list = rows.map(\.rule).filter { !$0.from.trimmingCharacters(in: .whitespaces).isEmpty
            && !$0.to.trimmingCharacters(in: .whitespaces).isEmpty }
        atlas.applyRules(list)
        close()
    }

    private func close() {
        guard let w = window else { return }
        if let parent = w.sheetParent { parent.endSheet(w) }
        w.orderOut(nil)
        window = nil
    }
}

// MARK: - 单行

private final class RuleRow: NSView {

    private let sw = NSButton(checkboxWithTitle: "", target: nil, action: nil)
    private let nameField = NSTextField(string: "")
    private let fromField = NSTextField(string: "")
    private let toField = NSTextField(string: "")
    var onDelete: (() -> Void)?

    init(rule: Rule) {
        super.init(frame: .zero)
        translatesAutoresizingMaskIntoConstraints = false
        wantsLayer = true
        layer?.backgroundColor = Theme.panel.cgColor
        layer?.cornerRadius = 7
        layer?.borderWidth = 1
        layer?.borderColor = Theme.line.cgColor

        sw.state = rule.on ? .on : .off
        sw.controlSize = .small
        sw.setContentHuggingPriority(.required, for: .horizontal)

        for (f, v, ph) in [(nameField, rule.name, "规则名"),
                           (fromField, rule.from, "源目录段"),
                           (toField, rule.to, "目标目录段")] {
            f.stringValue = v
            f.placeholderString = ph
            f.font = Theme.sans(11)
            f.isBezeled = true
            f.bezelStyle = .roundedBezel
            f.focusRingType = .none
        }
        nameField.font = Theme.sans(11, .medium)

        let arrow = lbl("→", size: 11, color: Theme.ink3)
        let del = FlatButton("移除", size: 9.5) { [weak self] in self?.onDelete?() }
        del.contentTintColor = Theme.ink3

        let h = hstack([sw, nameField, fromField, arrow, toField, spacer(), del], spacing: 8)
        h.translatesAutoresizingMaskIntoConstraints = false
        addSubview(h)

        NSLayoutConstraint.activate([
            h.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 10),
            h.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -10),
            h.topAnchor.constraint(equalTo: topAnchor, constant: 6),
            h.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -6),
            heightAnchor.constraint(equalToConstant: 36),
            // 三段输入框按比例分宽度，比写死像素在不同字号下更稳
            fromField.widthAnchor.constraint(equalTo: nameField.widthAnchor, multiplier: 0.62),
            toField.widthAnchor.constraint(equalTo: nameField.widthAnchor, multiplier: 0.62),
        ])
    }

    required init?(coder: NSCoder) { fatalError() }

    var rule: Rule {
        Rule(name: nameField.stringValue.isEmpty ? "未命名规则" : nameField.stringValue,
             from: fromField.stringValue, to: toField.stringValue,
             on: sw.state == .on)
    }
}
