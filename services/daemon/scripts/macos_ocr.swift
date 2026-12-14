import AppKit
import CoreText
import Foundation
import ImageIO
import PDFKit
import Vision

struct OcrOutput: Encodable {
    let ok: Bool
    let pages: [String]
    let text: String
    let page_count: Int
    let error: String?
}

struct RenderOutput: Encodable {
    let ok: Bool
    let files: [String]
    let page_count: Int
    let error: String?
}

struct QuizPdfQuestion: Decodable {
    let index: Int
    let type: String
    let stem: String
    let options: [String]
    let answer: String
    let explanation: String
    let source_ref: String
    let knowledge_point: String
    let diagram_svg: String?
    let image_path: String?
}

struct QuizPdfInput: Decodable {
    let title: String
    let subtitle: String
    let include_answers: Bool
    let questions: [QuizPdfQuestion]
}

struct PdfGenOutput: Encodable {
    let ok: Bool
    let path: String
    let page_count: Int
    let error: String?
}

func emitJSON<T: Encodable>(_ value: T) {
    let encoder = JSONEncoder()
    if let data = try? encoder.encode(value), let str = String(data: data, encoding: .utf8) {
        print(str)
    } else {
        print("{\"ok\":false,\"error\":\"json encode failed\"}")
    }
}

func recognizeText(from cgImage: CGImage) throws -> String {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.usesLanguageCorrection = true
    request.recognitionLanguages = ["zh-Hans", "zh-Hant", "en-US"]

    let handler = VNImageRequestHandler(cgImage: cgImage, options: [:])
    try handler.perform([request])

    guard let observations = request.results else { return "" }
    let lines = observations.compactMap { obs in
        obs.topCandidates(1).first?.string.trimmingCharacters(in: .whitespacesAndNewlines)
    }.filter { !$0.isEmpty }
    return lines.joined(separator: "\n")
}

func renderPDFPage(_ page: PDFPage, scale: CGFloat = 2.0, maxDim: CGFloat = 2200) -> CGImage? {
    let mediaRect = page.bounds(for: .mediaBox)
    guard mediaRect.width > 0, mediaRect.height > 0 else { return nil }
    var targetW = mediaRect.width * scale
    var targetH = mediaRect.height * scale
    let longest = max(targetW, targetH)
    if longest > maxDim {
        let ratio = maxDim / longest
        targetW *= ratio
        targetH *= ratio
    }
    let width = max(1, Int(targetW.rounded()))
    let height = max(1, Int(targetH.rounded()))

    let colorSpace = CGColorSpaceCreateDeviceRGB()
    guard let ctx = CGContext(
        data: nil,
        width: width,
        height: height,
        bitsPerComponent: 8,
        bytesPerRow: 0,
        space: colorSpace,
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ) else { return nil }

    ctx.setFillColor(NSColor.white.cgColor)
    ctx.fill(CGRect(x: 0, y: 0, width: width, height: height))

    let sx = CGFloat(width) / mediaRect.width
    let sy = CGFloat(height) / mediaRect.height
    ctx.saveGState()
    ctx.scaleBy(x: sx, y: sy)
    ctx.translateBy(x: -mediaRect.origin.x, y: -mediaRect.origin.y)
    page.draw(with: .mediaBox, to: ctx)
    ctx.restoreGState()

    return ctx.makeImage()
}

func loadCGImage(at url: URL) -> CGImage? {
    guard let src = CGImageSourceCreateWithURL(url as CFURL, nil) else { return nil }
    return CGImageSourceCreateImageAtIndex(src, 0, nil)
}

func saveJPEG(_ image: CGImage, to url: URL, quality: CGFloat = 0.82) -> Bool {
    let rep = NSBitmapImageRep(cgImage: image)
    guard let data = rep.representation(using: .jpeg, properties: [.compressionFactor: quality]) else {
        return false
    }
    do {
        try data.write(to: url)
        return true
    } catch {
        return false
    }
}

func runOCR(path: String, maxPages: Int) {
    let url = URL(fileURLWithPath: path)
    let ext = url.pathExtension.lowercased()

    if ext == "pdf" {
        guard let doc = PDFDocument(url: url) else {
            emitJSON(OcrOutput(ok: false, pages: [], text: "", page_count: 0, error: "Failed to open PDF"))
            return
        }
        let total = doc.pageCount
        let limit = min(total, maxPages)
        var pageTexts: [String] = []
        var combined: [String] = []
        for idx in 0..<limit {
            autoreleasepool {
                guard let page = doc.page(at: idx),
                      let cg = renderPDFPage(page, scale: 2.0, maxDim: 2200) else {
                    pageTexts.append("")
                    return
                }
                let txt = (try? recognizeText(from: cg)) ?? ""
                pageTexts.append(txt)
                if !txt.isEmpty {
                    combined.append("[第\(idx + 1)页]\n\(txt)")
                }
            }
        }
        emitJSON(
            OcrOutput(
                ok: true,
                pages: pageTexts,
                text: combined.joined(separator: "\n\n"),
                page_count: total,
                error: nil
            )
        )
        return
    }

    guard let cg = loadCGImage(at: url) else {
        emitJSON(OcrOutput(ok: false, pages: [], text: "", page_count: 0, error: "Failed to load image"))
        return
    }
    do {
        let txt = try recognizeText(from: cg)
        emitJSON(OcrOutput(ok: true, pages: [txt], text: txt, page_count: 1, error: nil))
    } catch {
        emitJSON(OcrOutput(ok: false, pages: [], text: "", page_count: 1, error: error.localizedDescription))
    }
}

func runRenderPDF(pdfPath: String, outDir: String, maxPages: Int, singlePage: Int? = nil) {
    let pdfURL = URL(fileURLWithPath: pdfPath)
    let outURL = URL(fileURLWithPath: outDir, isDirectory: true)
    try? FileManager.default.createDirectory(at: outURL, withIntermediateDirectories: true)

    guard let doc = PDFDocument(url: pdfURL) else {
        emitJSON(RenderOutput(ok: false, files: [], page_count: 0, error: "Failed to open PDF"))
        return
    }
    let total = doc.pageCount
    let indices: [Int]
    if let p = singlePage {
        let idx = max(0, min(total - 1, p - 1))
        indices = total > 0 ? [idx] : []
    } else {
        let limit = min(total, maxPages)
        indices = Array(0..<limit)
    }
    var saved: [String] = []
    for idx in indices {
        autoreleasepool {
            guard let page = doc.page(at: idx),
                  let cg = renderPDFPage(page, scale: 1.8, maxDim: 1600) else { return }
            let dest = outURL.appendingPathComponent(String(format: "page_%03d.jpg", idx + 1))
            if saveJPEG(cg, to: dest, quality: 0.80) {
                saved.append(dest.path)
            }
        }
    }
    emitJSON(RenderOutput(ok: true, files: saved, page_count: total, error: nil))
}

func makeFont(size: CGFloat, bold: Bool = false) -> NSFont {
    let name = bold ? "PingFangSC-Semibold" : "PingFangSC-Regular"
    if let f = NSFont(name: name, size: size) {
        return f
    }
    return bold ? NSFont.boldSystemFont(ofSize: size) : NSFont.systemFont(ofSize: size)
}

func loadSvgAsCGImage(_ svgString: String) -> CGImage? {
    guard let data = svgString.data(using: .utf8),
          let img = NSImage(data: data) else {
        return nil
    }
    var rect = CGRect(origin: .zero, size: img.size)
    if rect.width <= 1 || rect.height <= 1 {
        rect = CGRect(x: 0, y: 0, width: 420, height: 150)
    }
    let scale: CGFloat = 2.0
    let w = max(1, Int((rect.width * scale).rounded()))
    let h = max(1, Int((rect.height * scale).rounded()))
    let colorSpace = CGColorSpaceCreateDeviceRGB()
    guard let ctx = CGContext(
        data: nil,
        width: w,
        height: h,
        bitsPerComponent: 8,
        bytesPerRow: 0,
        space: colorSpace,
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ) else { return nil }
    ctx.setFillColor(NSColor.white.cgColor)
    ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
    ctx.scaleBy(x: scale, y: scale)
    let nsCtx = NSGraphicsContext(cgContext: ctx, flipped: false)
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = nsCtx
    img.draw(in: CGRect(origin: .zero, size: rect.size))
    NSGraphicsContext.restoreGraphicsState()
    return ctx.makeImage()
}

func makeAttributedBlock(
    _ text: String,
    size: CGFloat = 11.0,
    bold: Bool = false,
    color: NSColor = NSColor(calibratedWhite: 0.10, alpha: 1.0),
    align: NSTextAlignment = .left,
    lineSpacing: CGFloat = 4.5,
    indent: CGFloat = 0
) -> NSAttributedString {
    let pStyle = NSMutableParagraphStyle()
    pStyle.alignment = align
    pStyle.lineSpacing = lineSpacing
    pStyle.firstLineHeadIndent = indent
    pStyle.headIndent = indent
    let attrs: [NSAttributedString.Key: Any] = [
        .font: makeFont(size: size, bold: bold),
        .foregroundColor: color,
        .paragraphStyle: pStyle,
    ]
    return NSAttributedString(string: text, attributes: attrs)
}

func runRenderQuizPDF(jsonPath: String, outPdfPath: String) {
    let jsonURL = URL(fileURLWithPath: jsonPath)
    guard let raw = try? Data(contentsOf: jsonURL),
          let spec = try? JSONDecoder().decode(QuizPdfInput.self, from: raw) else {
        emitJSON(PdfGenOutput(ok: false, path: outPdfPath, page_count: 0, error: "Invalid quiz JSON"))
        return
    }

    var mediaBox = CGRect(x: 0, y: 0, width: 595.28, height: 841.89)
    let outURL = URL(fileURLWithPath: outPdfPath)
    try? FileManager.default.createDirectory(
        at: outURL.deletingLastPathComponent(),
        withIntermediateDirectories: true
    )
    guard let ctx = CGContext(outURL as CFURL, mediaBox: &mediaBox, nil) else {
        emitJSON(PdfGenOutput(ok: false, path: outPdfPath, page_count: 0, error: "Failed to create PDF context"))
        return
    }

    let marginX: CGFloat = 44
    let marginTop: CGFloat = 44
    let marginBottom: CGFloat = 46
    let contentWidth = mediaBox.width - marginX * 2
    var pageCount = 0
    var cursorY: CGFloat = 0

    func drawFooter() {
        let footer = NSAttributedString(
            string: "Hyperman K12 · 第 \(pageCount) 页",
            attributes: [
                .font: makeFont(size: 8.5),
                .foregroundColor: NSColor(calibratedWhite: 0.55, alpha: 1.0),
            ]
        )
        let line = CTLineCreateWithAttributedString(footer)
        let bounds = CTLineGetBoundsWithOptions(line, [])
        ctx.textPosition = CGPoint(x: (mediaBox.width - bounds.width) / 2.0, y: 20)
        CTLineDraw(line, ctx)
    }

    func beginPage() {
        if pageCount > 0 {
            drawFooter()
            ctx.endPDFPage()
        }
        pageCount += 1
        ctx.beginPDFPage(nil)
        ctx.setFillColor(NSColor.white.cgColor)
        ctx.fill(mediaBox)
        cursorY = mediaBox.height - marginTop
    }

    func ensureSpace(_ needed: CGFloat) {
        if pageCount == 0 || (cursorY - needed) < marginBottom {
            beginPage()
        }
    }

    func measureHeight(_ attr: NSAttributedString, width: CGFloat) -> CGFloat {
        let framesetter = CTFramesetterCreateWithAttributedString(attr as CFAttributedString)
        let suggested = CTFramesetterSuggestFrameSizeWithConstraints(
            framesetter,
            CFRange(location: 0, length: attr.length),
            nil,
            CGSize(width: width, height: CGFloat.greatestFiniteMagnitude),
            nil
        )
        return ceil(suggested.height) + 2
    }

    func drawTextBlock(
        _ attr: NSAttributedString,
        xOffset: CGFloat = 0,
        width: CGFloat? = nil,
        spaceAfter: CGFloat = 5,
        backgroundColor: NSColor? = nil,
        borderColor: NSColor? = nil,
        paddingX: CGFloat = 0,
        paddingY: CGFloat = 0
    ) {
        let boxW = width ?? (contentWidth - xOffset)
        let innerW = max(60, boxW - paddingX * 2)
        let textH = measureHeight(attr, width: innerW)
        let totalH = textH + paddingY * 2
        let maxPageH = mediaBox.height - marginTop - marginBottom

        if totalH <= maxPageH {
            ensureSpace(totalH + spaceAfter)
            let boxRect = CGRect(x: marginX + xOffset, y: cursorY - totalH, width: boxW, height: totalH)
            if let bg = backgroundColor {
                ctx.saveGState()
                ctx.setFillColor(bg.cgColor)
                let rounded = CGPath(roundedRect: boxRect, cornerWidth: 5, cornerHeight: 5, transform: nil)
                ctx.addPath(rounded)
                ctx.fillPath()
                if let bc = borderColor {
                    ctx.setStrokeColor(bc.cgColor)
                    ctx.setLineWidth(0.75)
                    ctx.addPath(rounded)
                    ctx.strokePath()
                }
                ctx.restoreGState()
            }
            let textRect = CGRect(
                x: boxRect.minX + paddingX,
                y: boxRect.minY + paddingY,
                width: innerW,
                height: textH
            )
            let framesetter = CTFramesetterCreateWithAttributedString(attr as CFAttributedString)
            let path = CGMutablePath()
            path.addRect(textRect)
            let frame = CTFramesetterCreateFrame(framesetter, CFRange(location: 0, length: 0), path, nil)
            CTFrameDraw(frame, ctx)
            cursorY -= (totalH + spaceAfter)
            return
        }

        // Paginate extra-long text blocks smoothly across pages
        let framesetter = CTFramesetterCreateWithAttributedString(attr as CFAttributedString)
        var pos = 0
        while pos < attr.length {
            if cursorY - 40 < marginBottom {
                beginPage()
            }
            let availH = max(40, cursorY - marginBottom)
            let rect = CGRect(x: marginX + xOffset + paddingX, y: marginBottom, width: innerW, height: availH)
            let path = CGMutablePath()
            path.addRect(rect)
            let frame = CTFramesetterCreateFrame(framesetter, CFRange(location: pos, length: 0), path, nil)
            CTFrameDraw(frame, ctx)
            let visible = CTFrameGetVisibleStringRange(frame)
            if visible.length <= 0 { break }
            pos += visible.length
            if pos < attr.length {
                beginPage()
            } else {
                let remAttr = attr.attributedSubstring(from: NSRange(location: pos - visible.length, length: visible.length))
                let usedH = measureHeight(remAttr, width: innerW)
                cursorY = max(marginBottom, cursorY - usedH - spaceAfter)
            }
        }
    }

    func drawDivider(color: NSColor = NSColor(calibratedWhite: 0.80, alpha: 1.0), dashed: Bool = false, spaceAfter: CGFloat = 10) {
        ensureSpace(spaceAfter + 4)
        ctx.saveGState()
        ctx.setStrokeColor(color.cgColor)
        ctx.setLineWidth(dashed ? 0.6 : 0.9)
        if dashed {
            ctx.setLineDash(phase: 0, lengths: [3, 3])
        }
        ctx.move(to: CGPoint(x: marginX, y: cursorY - 2))
        ctx.addLine(to: CGPoint(x: marginX + contentWidth, y: cursorY - 2))
        ctx.strokePath()
        ctx.restoreGState()
        cursorY -= (spaceAfter + 2)
    }

    func drawImageBlock(_ cgImg: CGImage, caption: String?, maxHeight: CGFloat = 210) {
        let imgW = CGFloat(cgImg.width)
        let imgH = CGFloat(cgImg.height)
        guard imgW > 0, imgH > 0 else { return }
        let maxW = contentWidth - 28
        let ratio = min(maxW / imgW, maxHeight / imgH, 1.0)
        let drawW = max(40, imgW * ratio)
        let drawH = max(30, imgH * ratio)
        let capH: CGFloat = caption != nil ? 16 : 0
        ensureSpace(drawH + capH + 14)

        let drawX = marginX + 14
        let drawY = cursorY - drawH - 4
        let imgRect = CGRect(x: drawX, y: drawY, width: drawW, height: drawH)

        ctx.saveGState()
        ctx.setFillColor(NSColor.white.cgColor)
        ctx.fill(imgRect)
        ctx.draw(cgImg, in: imgRect)
        ctx.setStrokeColor(NSColor(calibratedWhite: 0.84, alpha: 1.0).cgColor)
        ctx.setLineWidth(0.75)
        ctx.stroke(imgRect)
        ctx.restoreGState()

        cursorY = drawY - 4
        if let cap = caption {
            drawTextBlock(
                makeAttributedBlock(cap, size: 8.5, color: NSColor(calibratedWhite: 0.45, alpha: 1.0)),
                xOffset: 14,
                spaceAfter: 6
            )
        } else {
            cursorY -= 4
        }
    }

    // Start first page & Header
    beginPage()
    drawTextBlock(
        makeAttributedBlock(spec.title, size: 16.5, bold: true, align: .center, lineSpacing: 3),
        spaceAfter: 5
    )
    drawTextBlock(
        makeAttributedBlock(
            spec.subtitle,
            size: 9.5,
            color: NSColor(calibratedWhite: 0.36, alpha: 1.0),
            align: .center,
            lineSpacing: 3
        ),
        spaceAfter: 8
    )
    if !spec.include_answers {
        drawTextBlock(
            makeAttributedBlock(
                "姓名：______________      日期：______________      得分：________",
                size: 10.5,
                color: NSColor(calibratedWhite: 0.22, alpha: 1.0),
                align: .center
            ),
            spaceAfter: 8
        )
    }
    drawDivider(color: NSColor(calibratedWhite: 0.72, alpha: 1.0), dashed: false, spaceAfter: 10)

    // Render each question with explicit type header, multi-line stem, per-line options & optional diagram
    for q in spec.questions {
        // Keep question header + first lines together
        ensureSpace(88)

        let typeLabel = q.type.isEmpty ? "解答题" : q.type
        let headerAttr = NSMutableAttributedString()
        headerAttr.append(
            NSAttributedString(
                string: "第 \(q.index) 题  ",
                attributes: [
                    .font: makeFont(size: 11.5, bold: true),
                    .foregroundColor: NSColor(calibratedRed: 0.16, green: 0.24, blue: 0.62, alpha: 1.0),
                ]
            )
        )
        headerAttr.append(
            NSAttributedString(
                string: "【\(typeLabel)】",
                attributes: [
                    .font: makeFont(size: 10.5, bold: true),
                    .foregroundColor: NSColor(calibratedRed: 0.12, green: 0.36, blue: 0.58, alpha: 1.0),
                ]
            )
        )
        if !q.knowledge_point.isEmpty {
            headerAttr.append(
                NSAttributedString(
                    string: "   考点：\(q.knowledge_point)",
                    attributes: [
                        .font: makeFont(size: 9.0, bold: false),
                        .foregroundColor: NSColor(calibratedWhite: 0.45, alpha: 1.0),
                    ]
                )
            )
        }
        drawTextBlock(headerAttr, spaceAfter: 4)

        // Multi-line question stem (each line clearly spaced)
        let stemLines = q.stem
            .components(separatedBy: .newlines)
            .map { $0.trimmingCharacters(in: .whitespaces) }
            .filter { !$0.isEmpty }
        if stemLines.isEmpty {
            drawTextBlock(makeAttributedBlock(q.stem, size: 11.0, indent: 8), spaceAfter: 5)
        } else {
            for (lineIdx, ln) in stemLines.enumerated() {
                drawTextBlock(
                    makeAttributedBlock(
                        ln,
                        size: 11.0,
                        bold: lineIdx == 0 && stemLines.count == 1 && q.options.isEmpty ? false : false,
                        lineSpacing: 4.5,
                        indent: lineIdx == 0 ? 8 : 16
                    ),
                    spaceAfter: lineIdx == stemLines.count - 1 ? 6 : 3
                )
            }
        }

        // Optional diagram (inline SVG or original worksheet figure image)
        if let svg = q.diagram_svg, !svg.isEmpty, let cgSvg = loadSvgAsCGImage(svg) {
            drawImageBlock(cgSvg, caption: nil, maxHeight: 165)
        } else if let imgPath = q.image_path, !imgPath.isEmpty,
                  let cgImg = loadCGImage(at: URL(fileURLWithPath: imgPath)) {
            drawImageBlock(cgImg, caption: "（原卷参考配图）", maxHeight: 220)
        }

        // Per-line options (A / B / C / D strictly one per row)
        if !q.options.isEmpty {
            for opt in q.options {
                drawTextBlock(
                    makeAttributedBlock(
                        opt,
                        size: 10.5,
                        color: NSColor(calibratedWhite: 0.14, alpha: 1.0),
                        lineSpacing: 3.5,
                        indent: 18
                    ),
                    spaceAfter: 3
                )
            }
            cursorY -= 3
        }

        if spec.include_answers {
            let ansAttr = NSMutableAttributedString()
            let pStyle = NSMutableParagraphStyle()
            pStyle.lineSpacing = 4.0
            ansAttr.append(
                NSAttributedString(
                    string: "【参考答案】\(q.answer.isEmpty ? "—" : q.answer)",
                    attributes: [
                        .font: makeFont(size: 10.5, bold: true),
                        .foregroundColor: NSColor(calibratedRed: 0.06, green: 0.44, blue: 0.26, alpha: 1.0),
                        .paragraphStyle: pStyle,
                    ]
                )
            )
            if !q.explanation.isEmpty {
                ansAttr.append(
                    NSAttributedString(
                        string: "\n【解析】\(q.explanation)",
                        attributes: [
                            .font: makeFont(size: 9.8, bold: false),
                            .foregroundColor: NSColor(calibratedWhite: 0.20, alpha: 1.0),
                            .paragraphStyle: pStyle,
                        ]
                    )
                )
            }
            if !q.source_ref.isEmpty {
                ansAttr.append(
                    NSAttributedString(
                        string: "\n来源：\(q.source_ref)",
                        attributes: [
                            .font: makeFont(size: 8.8, bold: false),
                            .foregroundColor: NSColor(calibratedWhite: 0.46, alpha: 1.0),
                            .paragraphStyle: pStyle,
                        ]
                    )
                )
            }
            drawTextBlock(
                ansAttr,
                xOffset: 10,
                spaceAfter: 10,
                backgroundColor: NSColor(calibratedRed: 0.95, green: 0.98, blue: 0.96, alpha: 1.0),
                borderColor: NSColor(calibratedRed: 0.78, green: 0.89, blue: 0.82, alpha: 1.0),
                paddingX: 9,
                paddingY: 7
            )
        } else {
            let answerLines = q.options.isEmpty ? 3 : 1
            ensureSpace(CGFloat(answerLines) * 22 + 20)
            drawTextBlock(
                makeAttributedBlock("答：", size: 10.0, color: NSColor(calibratedWhite: 0.42, alpha: 1.0), indent: 10),
                spaceAfter: 4
            )
            for _ in 0..<answerLines {
                cursorY -= 18
                ctx.saveGState()
                ctx.setStrokeColor(NSColor(calibratedWhite: 0.84, alpha: 1.0).cgColor)
                ctx.setLineWidth(0.55)
                ctx.setLineDash(phase: 0, lengths: [2, 2])
                ctx.move(to: CGPoint(x: marginX + 12, y: cursorY))
                ctx.addLine(to: CGPoint(x: marginX + contentWidth, y: cursorY))
                ctx.strokePath()
                ctx.restoreGState()
                cursorY -= 4
            }
            cursorY -= 8
        }
    }

    if pageCount > 0 {
        drawFooter()
        ctx.endPDFPage()
    }
    ctx.closePDF()
    emitJSON(PdfGenOutput(ok: true, path: outPdfPath, page_count: pageCount, error: nil))
}

let args = CommandLine.arguments
guard args.count >= 3 else {
    emitJSON(OcrOutput(ok: false, pages: [], text: "", page_count: 0, error: "Usage: hyperman-ocr <ocr|render-pdf|render-quiz-pdf> <path> [out] [--max-pages N] [--page N]"))
    exit(1)
}

let command = args[1]
var maxPages = 20
if let idx = args.firstIndex(of: "--max-pages"), idx + 1 < args.count, let parsed = Int(args[idx + 1]) {
    maxPages = max(1, min(parsed, 60))
}
var singlePage: Int? = nil
if let idx = args.firstIndex(of: "--page"), idx + 1 < args.count, let parsed = Int(args[idx + 1]) {
    singlePage = max(1, min(parsed, 120))
}

if command == "ocr" {
    runOCR(path: args[2], maxPages: maxPages)
} else if command == "render-pdf", args.count >= 4 {
    runRenderPDF(pdfPath: args[2], outDir: args[3], maxPages: min(maxPages, 12), singlePage: singlePage)
} else if command == "render-quiz-pdf", args.count >= 4 {
    runRenderQuizPDF(jsonPath: args[2], outPdfPath: args[3])
} else {
    emitJSON(OcrOutput(ok: false, pages: [], text: "", page_count: 0, error: "Unknown command: \(command)"))
    exit(1)
}
