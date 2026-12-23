import CoreGraphics
import CoreText
import ImageIO
import Foundation

let size = 1024
let cs = CGColorSpaceCreateDeviceRGB()
let ctx = CGContext(data: nil, width: size, height: size, bitsPerComponent: 8,
                    bytesPerRow: 0, space: cs,
                    bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!

// Rounded-rect background with blue gradient (Apple-ish accent)
let inset: CGFloat = 72
let rect = CGRect(x: inset, y: inset,
                  width: CGFloat(size - 2 * Int(inset)), height: CGFloat(size - 2 * Int(inset)))
let radius: CGFloat = 190
let path = CGPath(roundedRect: rect, cornerWidth: radius, cornerHeight: radius, transform: nil)

let colors = [
    CGColor(red: 0.36, green: 0.68, blue: 1.00, alpha: 1),   // top: light blue
    CGColor(red: 0.04, green: 0.52, blue: 1.00, alpha: 1),   // bottom: #0a84ff
] as CFArray
let gradient = CGGradient(colorsSpace: cs, colors: colors, locations: [0, 1])!

ctx.saveGState()
ctx.addPath(path)
ctx.clip()
// CG y-axis is bottom-up: start at top (y=size) -> end at bottom (y=0)
ctx.drawLinearGradient(gradient, start: CGPoint(x: 0, y: CGFloat(size)),
                       end: CGPoint(x: 0, y: 0), options: [])
ctx.restoreGState()

// White "7z" glyph, centered
let font = CTFontCreateWithName("HelveticaNeue-Bold" as CFString, 400, nil)
let fg = CGColor(red: 1, green: 1, blue: 1, alpha: 1)
let attrs: [NSAttributedString.Key: Any] = [
    kCTFontAttributeName as NSAttributedString.Key: font,
    kCTForegroundColorAttributeName as NSAttributedString.Key: fg,
]
let attrStr = NSAttributedString(string: "7z", attributes: attrs)
let line = CTLineCreateWithAttributedString(attrStr)
let bounds = CTLineGetImageBounds(line, ctx)
let x = (CGFloat(size) - bounds.width) / 2 - bounds.origin.x
let y = (CGFloat(size) - bounds.height) / 2 - bounds.origin.y
ctx.textPosition = CGPoint(x: x, y: y)
CTLineDraw(line, ctx)

// Write PNG
let img = ctx.makeImage()!
let outURL = URL(fileURLWithPath: "icon-source.png") as CFURL
let dest = CGImageDestinationCreateWithURL(outURL, "public.png" as CFString, 1, nil)!
CGImageDestinationAddImage(dest, img, nil)
CGImageDestinationFinalize(dest)
print("icon-source.png written")