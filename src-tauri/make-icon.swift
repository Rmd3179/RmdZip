import CoreGraphics
import ImageIO
import Foundation

let size = 1024
let cs = CGColorSpaceCreateDeviceRGB()
let ctx = CGContext(data: nil, width: size, height: size, bitsPerComponent: 8,
                    bytesPerRow: 0, space: cs,
                    bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!

// --- Background: rounded-rect with deep-blue -> cyan gradient (Apple-ish accent) ---
let inset: CGFloat = 64
let rect = CGRect(x: inset, y: inset,
                  width: CGFloat(size - 2 * Int(inset)), height: CGFloat(size - 2 * Int(inset)))
let radius: CGFloat = 200
let path = CGPath(roundedRect: rect, cornerWidth: radius, cornerHeight: radius, transform: nil)

let bgColors = [
    CGColor(red: 0.13, green: 0.55, blue: 1.00, alpha: 1),   // top: bright blue
    CGColor(red: 0.03, green: 0.30, blue: 0.78, alpha: 1),   // bottom: deep navy-blue
] as CFArray
let bgGradient = CGGradient(colorsSpace: cs, colors: bgColors, locations: [0, 1])!

ctx.saveGState()
ctx.addPath(path)
ctx.clip()
ctx.drawLinearGradient(bgGradient, start: CGPoint(x: 0, y: CGFloat(size)),
                       end: CGPoint(x: 0, y: 0), options: [])

// Soft top sheen (glass highlight)
let sheenColors = [
    CGColor(red: 1, green: 1, blue: 1, alpha: 0.30),
    CGColor(red: 1, green: 1, blue: 1, alpha: 0.0),
] as CFArray
let sheen = CGGradient(colorsSpace: cs, colors: sheenColors, locations: [0, 1])!
ctx.drawLinearGradient(sheen, start: CGPoint(x: 0, y: CGFloat(size)),
                       end: CGPoint(x: 0, y: CGFloat(size) * 0.52), options: [])

// Subtle darker vignette at bottom
let vigColors = [
    CGColor(red: 0, green: 0, blue: 0.35, alpha: 0),
    CGColor(red: 0, green: 0, blue: 0.35, alpha: 0.25),
] as CFArray
let vig = CGGradient(colorsSpace: cs, colors: vigColors, locations: [0, 1])!
ctx.drawLinearGradient(vig, start: CGPoint(x: 0, y: CGFloat(size) * 0.55),
                       end: CGPoint(x: 0, y: 0), options: [])
ctx.restoreGState()

// --- Glyph: white archive box with zipper ---
let glyphCenter = CGPoint(x: CGFloat(size) / 2, y: CGFloat(size) / 2 - 14)

// Box body (rounded rect)
let boxW: CGFloat = 540
let boxH: CGFloat = 420
let boxY = glyphCenter.y - boxH / 2
let boxRect = CGRect(x: glyphCenter.x - boxW / 2, y: boxY, width: boxW, height: boxH)
let boxRadius: CGFloat = 70
let boxPath = CGPath(roundedRect: boxRect, cornerWidth: boxRadius, cornerHeight: boxRadius, transform: nil)

ctx.saveGState()
// Drop shadow
ctx.setShadow(offset: CGSize(width: 0, height: -14), blur: 30, color: CGColor(red: 0.02, green: 0.12, blue: 0.45, alpha: 0.45))
ctx.addPath(boxPath)
ctx.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 0.96))
ctx.fillPath()
ctx.restoreGState()

// Slight top edge highlight on the box
ctx.saveGState()
ctx.addPath(boxPath)
ctx.clip()
let hlColors = [
    CGColor(red: 1, green: 1, blue: 1, alpha: 0.55),
    CGColor(red: 1, green: 1, blue: 1, alpha: 0),
] as CFArray
let hl = CGGradient(colorsSpace: cs, colors: hlColors, locations: [0, 1])!
ctx.drawLinearGradient(hl, start: CGPoint(x: 0, y: boxY + boxH),
                        end: CGPoint(x: 0, y: boxY + boxH - 120), options: [])
ctx.restoreGState()

// Zipper track (vertical channel, centered) — soft light-blue groove
let trackW: CGFloat = 84
let trackH = boxH
let trackX = glyphCenter.x - trackW / 2
let trackRect = CGRect(x: trackX, y: boxY, width: trackW, height: trackH)
let trackPath = CGPath(roundedRect: trackRect, cornerWidth: 30, cornerHeight: 30, transform: nil)
ctx.addPath(trackPath)
ctx.setFillColor(CGColor(red: 0.86, green: 0.91, blue: 0.98, alpha: 1))
ctx.fillPath()

// Zipper teeth — small rounded rects, centered on track (above and below pull)
let toothW: CGFloat = 56
let toothH: CGFloat = 24
let teethOffsets: [CGFloat] = [96, 162, -96, -162]
for off in teethOffsets {
    let rect = CGRect(x: glyphCenter.x - toothW / 2, y: glyphCenter.y + off - toothH / 2, width: toothW, height: toothH)
    let toothPath = CGPath(roundedRect: rect, cornerWidth: 8, cornerHeight: 8, transform: nil)
    ctx.addPath(toothPath)
    ctx.setFillColor(CGColor(red: 0.10, green: 0.48, blue: 0.98, alpha: 1))
    ctx.fillPath()
}

// Zipper pull tab — rounded metal slider near bottom of track
let pullW: CGFloat = 92
let pullH: CGFloat = 110
let pullX = glyphCenter.x - pullW / 2
let pullY = glyphCenter.y - pullH / 2 - 4
let pullRect = CGRect(x: pullX, y: pullY, width: pullW, height: pullH)
let pullPath = CGPath(roundedRect: pullRect, cornerWidth: 34, cornerHeight: 34, transform: nil)

ctx.saveGState()
ctx.setShadow(offset: CGSize(width: 0, height: -6), blur: 12, color: CGColor(red: 0.02, green: 0.12, blue: 0.45, alpha: 0.5))
ctx.addPath(pullPath)
ctx.clip()
let pullGrad = CGGradient(colorsSpace: cs, colors: [
    CGColor(red: 0.16, green: 0.56, blue: 1.00, alpha: 1),
    CGColor(red: 0.05, green: 0.34, blue: 0.85, alpha: 1),
] as CFArray, locations: [0, 1])!
ctx.drawLinearGradient(pullGrad, start: CGPoint(x: 0, y: pullY + pullH),
                       end: CGPoint(x: 0, y: pullY), options: [.drawsBeforeStartLocation, .drawsAfterEndLocation])
ctx.restoreGState()
// Pull rivet hole
let rivet = CGRect(x: glyphCenter.x - 13, y: pullY + pullH / 2 - 13, width: 26, height: 26)
ctx.addPath(CGPath(ellipseIn: rivet, transform: nil))
ctx.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 0.92))
ctx.fillPath()

// Write PNG (next to this script)
let img = ctx.makeImage()!
let scriptDir = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
let outURL = scriptDir.appendingPathComponent("icon-source.png") as CFURL
let dest = CGImageDestinationCreateWithURL(outURL, "public.png" as CFString, 1, nil)!
CGImageDestinationAddImage(dest, img, nil)
CGImageDestinationFinalize(dest)
print("icon-source.png written")
