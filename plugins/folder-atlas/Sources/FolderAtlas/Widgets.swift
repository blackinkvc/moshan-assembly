import AppKit

// MARK: - 文本

func lbl(_ s: String, size: CGFloat = 11, weight: NSFont.Weight = .regular,
         color: NSColor = Theme.ink, mono: Bool = false) -> NSTextField {
    let t = NSTextField(labelWithString: s)
    t.font = mono ? Theme.mono(size, weight) : Theme.sans(size, weight)
    t.textColor = color
    t.lineBreakMode = .byTruncatingTail
    t.maximumNumberOfLines = 1
    t.cell?.truncatesLastVisibleLine = true
    t.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
    return t
}

func lblWrap(_ s: String, size: CGFloat = 11, color: NSColor = Theme.ink2) -> NSTextField {
    let t = NSTextField(wrappingLabelWithString: s)
    t.font = Theme.sans(size)
    t.textColor = color
    t.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
    return t
}

// MARK: - 栈

func hstack(_ views: [NSView], spacing: CGFloat = 6, align: NSLayoutConstraint.Attribute = .centerY) -> NSStackView {
    let s = NSStackView(views: views)
    s.orientation = .horizontal
    s.spacing = spacing
    s.alignment = align
    s.translatesAutoresizingMaskIntoConstraints = false
    return s
}

func vstack(_ views: [NSView], spacing: CGFloat = 6, align: NSLayoutConstraint.Attribute = .leading) -> NSStackView {
    let s = NSStackView(views: views)
    s.orientation = .vertical
    s.spacing = spacing
    // NSStackView 没有「撑满」对齐，用显式等宽约束实现
    s.alignment = (align == .width) ? .leading : align
    s.translatesAutoresizingMaskIntoConstraints = false
    if align == .width {
        for v in views {
            v.widthAnchor.constraint(equalTo: s.widthAnchor).isActive = true
        }
    }
    return s
}

func padded(_ v: NSView, _ top: CGFloat, _ left: CGFloat, _ bottom: CGFloat, _ right: CGFloat) -> NSView {
    let box = NSView()
    box.translatesAutoresizingMaskIntoConstraints = false
    box.addSubview(v)
    NSLayoutConstraint.activate([
        v.leadingAnchor.constraint(equalTo: box.leadingAnchor, constant: left),
        v.trailingAnchor.constraint(equalTo: box.trailingAnchor, constant: -right),
        v.topAnchor.constraint(equalTo: box.topAnchor, constant: top),
        v.bottomAnchor.constraint(equalTo: box.bottomAnchor, constant: -bottom),
    ])
    return box
}

func spacer() -> NSView {
    let v = NSView()
    v.translatesAutoresizingMaskIntoConstraints = false
    v.setContentHuggingPriority(.init(1), for: .horizontal)
    v.setContentCompressionResistancePriority(.init(1), for: .horizontal)
    return v
}

func hairline() -> NSView {
    let v = NSView()
    v.translatesAutoresizingMaskIntoConstraints = false
    v.wantsLayer = true
    v.layer?.backgroundColor = Theme.line.cgColor
    v.heightAnchor.constraint(equalToConstant: 1).isActive = true
    return v
}

func vhairline() -> NSView {
    let v = NSView()
    v.translatesAutoresizingMaskIntoConstraints = false
    v.wantsLayer = true
    v.layer?.backgroundColor = Theme.line.cgColor
    v.widthAnchor.constraint(equalToConstant: 1).isActive = true
    return v
}

final class FillStack: NSStackView {
    init(_ spacing: CGFloat) {
        super.init(frame: .zero)
        orientation = .vertical
        alignment = .leading
        self.spacing = spacing
        translatesAutoresizingMaskIntoConstraints = false
    }

    required init?(coder: NSCoder) { fatalError() }

    override func addArrangedSubview(_ view: NSView) {
        super.addArrangedSubview(view)
        if !(view is NSButton) {
            view.widthAnchor.constraint(equalTo: widthAnchor).isActive = true
        }
    }

    override func insertArrangedSubview(_ view: NSView, at index: Int) {
        super.insertArrangedSubview(view, at: index)
        if !(view is NSButton) {
            view.widthAnchor.constraint(equalTo: widthAnchor).isActive = true
        }
    }
}

// MARK: - 卡片

final class CardView: NSView {
    private let body: NSView

    init(title: String? = nil, trailing: String? = nil, content: NSView) {
        self.body = content
        super.init(frame: .zero)
        translatesAutoresizingMaskIntoConstraints = false
        wantsLayer = true
        layer?.backgroundColor = Theme.panel.cgColor
        layer?.cornerRadius = 9
        layer?.borderWidth = 1
        layer?.borderColor = Theme.line.cgColor

        var rows: [NSView] = []
        if let title {
            var head: [NSView] = [lbl(title, size: 11, weight: .semibold, color: Theme.ink2)]
            head.append(spacer())
            if let trailing { head.append(lbl(trailing, size: 9.5, color: Theme.ink3, mono: true)) }
            let h = hstack(head, spacing: 6)
            let headWrap = NSView()
            headWrap.translatesAutoresizingMaskIntoConstraints = false
            headWrap.addSubview(h)
            NSLayoutConstraint.activate([
                h.leadingAnchor.constraint(equalTo: headWrap.leadingAnchor, constant: 11),
                h.trailingAnchor.constraint(equalTo: headWrap.trailingAnchor, constant: -11),
                h.topAnchor.constraint(equalTo: headWrap.topAnchor, constant: 9),
                h.bottomAnchor.constraint(equalTo: headWrap.bottomAnchor, constant: -7),
            ])
            rows.append(headWrap)
            rows.append(hairline())
        }
        let inner = NSView()
        inner.translatesAutoresizingMaskIntoConstraints = false
        inner.addSubview(content)
        NSLayoutConstraint.activate([
            content.leadingAnchor.constraint(equalTo: inner.leadingAnchor, constant: 11),
            content.trailingAnchor.constraint(equalTo: inner.trailingAnchor, constant: -11),
            content.topAnchor.constraint(equalTo: inner.topAnchor, constant: 9),
            content.bottomAnchor.constraint(equalTo: inner.bottomAnchor, constant: -9),
        ])
        rows.append(inner)

        let stack = vstack(rows, spacing: 0, align: .width)
        addSubview(stack)
        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo: leadingAnchor),
            stack.trailingAnchor.constraint(equalTo: trailingAnchor),
            stack.topAnchor.constraint(equalTo: topAnchor),
            stack.bottomAnchor.constraint(equalTo: bottomAnchor),
        ])
    }

    required init?(coder: NSCoder) { fatalError() }
}

// MARK: - 比例条

final class BarView: NSView {
    var ratio: Double = 0 { didSet { needsDisplay = true } }
    var color: NSColor = Theme.ink3 { didSet { needsDisplay = true } }
    var track: NSColor = Theme.lineSoft { didSet { needsDisplay = true } }

    init(height: CGFloat = 4) {
        super.init(frame: .zero)
        translatesAutoresizingMaskIntoConstraints = false
        wantsLayer = true
        heightAnchor.constraint(equalToConstant: height).isActive = true
        setContentHuggingPriority(.init(1), for: .horizontal)
    }

    required init?(coder: NSCoder) { fatalError() }

    override func draw(_ dirtyRect: NSRect) {
        let h = bounds.height
        let r = NSBezierPath(roundedRect: bounds, xRadius: h / 2, yRadius: h / 2)
        track.setFill(); r.fill()
        let w = max(2, bounds.width * CGFloat(min(1, max(0, ratio))))
        let f = NSBezierPath(roundedRect: NSRect(x: 0, y: 0, width: w, height: h),
                             xRadius: h / 2, yRadius: h / 2)
        color.setFill(); f.fill()
    }
}

// MARK: - 按钮

final class FlatButton: NSButton {
    var onClick: (() -> Void)?
    var active = false {
        didSet { restyle() }
    }
    var baseColor: NSColor = Theme.ink2
    private var hovering = false
    private var tracking: NSTrackingArea?

    init(_ title: String, icon: String? = nil, active: Bool = false,
         size: CGFloat = 11, onClick: (() -> Void)? = nil) {
        super.init(frame: .zero)
        self.onClick = onClick
        self.active = active
        isBordered = false
        bezelStyle = .regularSquare
        wantsLayer = true
        layer?.cornerRadius = 5
        font = Theme.sans(size, active ? .semibold : .regular)
        contentTintColor = active ? Theme.ink : Theme.ink2
        if let icon, let img = NSImage(systemSymbolName: icon, accessibilityDescription: nil) {
            image = img
            imagePosition = .imageLeading
            imageScaling = .scaleProportionallyDown
        }
        target = self
        action = #selector(fire)
        translatesAutoresizingMaskIntoConstraints = false
        heightAnchor.constraint(equalToConstant: 22).isActive = true
        pad = icon == nil ? 8 : 6
        let para = NSMutableParagraphStyle()
        para.alignment = .center
        attributedTitle = NSAttributedString(string: title, attributes: [
            .font: Theme.sans(size, active ? .semibold : .regular),
            .foregroundColor: active ? Theme.ink : Theme.ink2,
            .paragraphStyle: para,
        ])
        restyle()
    }

    private var pad: CGFloat = 7

    required init?(coder: NSCoder) { fatalError() }

    override var intrinsicContentSize: NSSize {
        let base = super.intrinsicContentSize
        return NSSize(width: base.width + pad * 2 + (image == nil ? 0 : 4), height: 22)
    }

    @objc private func fire() { onClick?() }

    private func restyle() {
        layer?.backgroundColor = active ? Theme.ink.withAlphaComponent(0.07).cgColor
            : (hovering ? Theme.ink.withAlphaComponent(0.04).cgColor : NSColor.clear.cgColor)
        layer?.borderWidth = active ? 1 : 0
        layer?.borderColor = Theme.line.cgColor
    }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let tracking { removeTrackingArea(tracking) }
        let t = NSTrackingArea(rect: bounds, options: [.mouseEnteredAndExited, .activeInKeyWindow],
                               owner: self, userInfo: nil)
        addTrackingArea(t)
        tracking = t
    }

    override func mouseEntered(with event: NSEvent) { hovering = true; restyle() }
    override func mouseExited(with event: NSEvent) { hovering = false; restyle() }
}

/// 带 hover 与点击的容器行
final class HoverRow: NSView {
    var onClick: (() -> Void)?
    var active = false { didSet { restyle() } }
    var highlightColor: NSColor = Theme.ink.withAlphaComponent(0.05)
    private var hovering = false
    private var tracking: NSTrackingArea?

    override init(frame: NSRect) {
        super.init(frame: frame)
        translatesAutoresizingMaskIntoConstraints = false
        wantsLayer = true
        layer?.cornerRadius = 6
    }

    required init?(coder: NSCoder) { fatalError() }

    private func restyle() {
        layer?.backgroundColor = (active || hovering) ? highlightColor.cgColor : NSColor.clear.cgColor
    }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let tracking { removeTrackingArea(tracking) }
        let t = NSTrackingArea(rect: bounds, options: [.mouseEnteredAndExited, .activeInKeyWindow, .inVisibleRect],
                               owner: self, userInfo: nil)
        addTrackingArea(t)
        tracking = t
    }

    override func mouseEntered(with event: NSEvent) { hovering = true; restyle() }
    override func mouseExited(with event: NSEvent) { hovering = false; restyle() }
    override func mouseDown(with event: NSEvent) { onClick?() }
}

// MARK: - 滚动容器

final class FlippedView: NSView {
    override var isFlipped: Bool { true }
}

func scrollWrap(_ doc: NSView, horizontal: Bool = false) -> NSScrollView {
    let sc = NSScrollView()
    sc.translatesAutoresizingMaskIntoConstraints = false
    sc.hasVerticalScroller = true
    sc.hasHorizontalScroller = horizontal
    sc.autohidesScrollers = true
    sc.drawsBackground = false
    sc.borderType = .noBorder
    sc.documentView = doc
    if !horizontal {
        doc.translatesAutoresizingMaskIntoConstraints = false
        doc.widthAnchor.constraint(equalTo: sc.contentView.widthAnchor).isActive = true
    }
    return sc
}

// MARK: - 徽标

func badge(_ text: String, color: NSColor = Theme.ink3) -> NSTextField {
    let t = lbl(text, size: 8.5, weight: .medium, color: color, mono: true)
    t.wantsLayer = true
    t.layer?.backgroundColor = color.withAlphaComponent(0.10).cgColor
    t.layer?.cornerRadius = 3
    t.alignment = .center
    let h = t.heightAnchor.constraint(equalToConstant: 13)
    h.isActive = true
    t.widthAnchor.constraint(greaterThanOrEqualToConstant: 16).isActive = true
    return t
}

// MARK: - 配色点

final class Dot: NSView {
    init(color: NSColor, size: CGFloat = 6) {
        super.init(frame: .zero)
        translatesAutoresizingMaskIntoConstraints = false
        wantsLayer = true
        layer?.backgroundColor = color.cgColor
        layer?.cornerRadius = size / 2
        widthAnchor.constraint(equalToConstant: size).isActive = true
        heightAnchor.constraint(equalToConstant: size).isActive = true
    }
    required init?(coder: NSCoder) { fatalError() }
}

// MARK: - 空状态

func emptyHint(_ text: String, size: CGFloat = 10.5) -> NSTextField {
    let t = lbl(text, size: size, color: Theme.ink3)
    t.alignment = .center
    return t
}

// MARK: - 轻量 Markdown 渲染（报告页用，只覆盖本应用自己产出的语法）

enum Markdown {

    private static func para(_ before: CGFloat = 0, _ after: CGFloat = 5,
                             indent: CGFloat = 0, first: CGFloat = 0,
                             line: CGFloat = 3.2) -> NSParagraphStyle {
        let p = NSMutableParagraphStyle()
        p.paragraphSpacingBefore = before
        p.paragraphSpacing = after
        p.lineSpacing = line
        p.headIndent = indent
        p.firstLineHeadIndent = first
        return p
    }

    static func render(_ md: String) -> NSAttributedString {
        let out = NSMutableAttributedString()
        for raw in md.components(separatedBy: "\n") {
            let line = raw.trimmingCharacters(in: .whitespaces)
            if line.isEmpty {
                out.append(NSAttributedString(string: "\n", attributes: [
                    .font: Theme.sans(5), .paragraphStyle: para(0, 0),
                ]))
                continue
            }
            if line.hasPrefix("# ") {
                append(out, String(line.dropFirst(2)), font: Theme.sans(20, .semibold),
                       color: Theme.ink, style: para(0, 10))
            } else if line.hasPrefix("## ") {
                append(out, String(line.dropFirst(3)), font: Theme.sans(13, .semibold),
                       color: Theme.ink, style: para(16, 6))
            } else if line.hasPrefix("### ") {
                append(out, String(line.dropFirst(4)), font: Theme.sans(11.5, .medium),
                       color: Theme.ink, style: para(10, 4))
            } else if line == "---" {
                append(out, "—" , font: Theme.sans(9), color: Theme.line, style: para(10, 8))
            } else if line.hasPrefix("- ") {
                let body = String(line.dropFirst(2))
                out.append(NSAttributedString(string: "·  ", attributes: [
                    .font: Theme.sans(11, .medium), .foregroundColor: Theme.ink3,
                    .paragraphStyle: para(1, 3, indent: 16, first: 2),
                ]))
                append(out, body, font: Theme.sans(10.5), color: Theme.ink2,
                       style: para(1, 3, indent: 16, first: 2))
            } else {
                append(out, line, font: Theme.sans(10.5), color: Theme.ink2, style: para(0, 5))
            }
        }
        return out
    }

    /// 单行内容：把 `code` 片段换成等宽 + 浅底
    private static func append(_ out: NSMutableAttributedString, _ text: String,
                              font: NSFont, color: NSColor, style: NSParagraphStyle) {
        var buffer = ""
        var inCode = false
        func flush() {
            guard !buffer.isEmpty else { return }
            out.append(NSAttributedString(string: buffer, attributes: [
                .font: inCode ? Theme.mono(font.pointSize - 1) : font,
                .foregroundColor: inCode ? Theme.teal : color,
                .backgroundColor: inCode ? Theme.lineSoft : NSColor.clear,
                .paragraphStyle: style,
            ]))
            buffer = ""
        }
        for ch in text {
            if ch == "`" { flush(); inCode.toggle() } else { buffer.append(ch) }
        }
        flush()
        out.append(NSAttributedString(string: "\n", attributes: [
            .font: font, .foregroundColor: color, .paragraphStyle: style,
        ]))
    }
}
