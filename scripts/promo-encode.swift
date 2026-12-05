// Encodes a folder of numbered PNG frames into an H.264 MP4 (AVFoundation) and an animated GIF
// (ImageIO), with nothing to install on a Mac. Used by scripts/promo.ts.
//
//   swift scripts/promo-encode.swift <framesDir> <fps> <out.mp4> <out.gif> [gifEvery]
//
// gifEvery: keep every Nth frame in the GIF (2 turns 30 fps frames into a 15 fps GIF).
import AVFoundation
import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

let args = CommandLine.arguments
guard args.count >= 5, let fps = Int32(args[2]) else {
  print("usage: promo-encode.swift <framesDir> <fps> <out.mp4> <out.gif> [gifEvery]")
  exit(1)
}
let dir = URL(fileURLWithPath: args[1])
let mp4URL = URL(fileURLWithPath: args[3])
let gifURL = URL(fileURLWithPath: args[4])
let gifEvery = args.count > 5 ? max(1, Int(args[5]) ?? 2) : 2

let files = try FileManager.default.contentsOfDirectory(atPath: dir.path).filter { $0.hasSuffix(".png") }.sorted()
guard !files.isEmpty else { print("no frames"); exit(1) }

func load(_ name: String) -> CGImage {
  let src = CGImageSourceCreateWithURL(dir.appendingPathComponent(name) as CFURL, nil)!
  return CGImageSourceCreateImageAtIndex(src, 0, nil)!
}

let first = load(files[0])
let width = first.width
let height = first.height

// ---------------------------------------------------------------- MP4

try? FileManager.default.removeItem(at: mp4URL)
let writer = try AVAssetWriter(outputURL: mp4URL, fileType: .mp4)
let input = AVAssetWriterInput(
  mediaType: .video,
  outputSettings: [
    AVVideoCodecKey: AVVideoCodecType.h264,
    AVVideoWidthKey: width,
    AVVideoHeightKey: height,
    AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: 6_000_000, AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel],
  ])
input.expectsMediaDataInRealTime = false
let adaptor = AVAssetWriterInputPixelBufferAdaptor(
  assetWriterInput: input,
  sourcePixelBufferAttributes: [
    kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32ARGB,
    kCVPixelBufferWidthKey as String: width,
    kCVPixelBufferHeightKey as String: height,
  ])
writer.add(input)
writer.startWriting()
writer.startSession(atSourceTime: .zero)

for (i, name) in files.enumerated() {
  let image = load(name)
  var buffer: CVPixelBuffer?
  CVPixelBufferPoolCreatePixelBuffer(nil, adaptor.pixelBufferPool!, &buffer)
  guard let pb = buffer else { continue }
  CVPixelBufferLockBaseAddress(pb, [])
  let ctx = CGContext(
    data: CVPixelBufferGetBaseAddress(pb), width: width, height: height, bitsPerComponent: 8,
    bytesPerRow: CVPixelBufferGetBytesPerRow(pb), space: CGColorSpaceCreateDeviceRGB(),
    bitmapInfo: CGImageAlphaInfo.noneSkipFirst.rawValue)!
  ctx.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
  CVPixelBufferUnlockBaseAddress(pb, [])
  while !input.isReadyForMoreMediaData { Thread.sleep(forTimeInterval: 0.002) }
  adaptor.append(pb, withPresentationTime: CMTime(value: CMTimeValue(i), timescale: fps))
}
input.markAsFinished()
let done = DispatchSemaphore(value: 0)
writer.finishWriting { done.signal() }
done.wait()
if writer.status != .completed { print("mp4 failed: \(String(describing: writer.error))"); exit(1) }

// ---------------------------------------------------------------- GIF

let kept = files.enumerated().filter { $0.offset % gifEvery == 0 }.map { $0.element }
try? FileManager.default.removeItem(at: gifURL)
let gif = CGImageDestinationCreateWithURL(gifURL as CFURL, UTType.gif.identifier as CFString, kept.count, nil)!
CGImageDestinationSetProperties(gif, [kCGImagePropertyGIFDictionary as String: [kCGImagePropertyGIFLoopCount as String: 0]] as CFDictionary)
let delay = Double(gifEvery) / Double(fps)
for name in kept {
  CGImageDestinationAddImage(
    gif, load(name),
    [kCGImagePropertyGIFDictionary as String: [kCGImagePropertyGIFDelayTime as String: delay, kCGImagePropertyGIFUnclampedDelayTime as String: delay]] as CFDictionary)
}
if !CGImageDestinationFinalize(gif) { print("gif failed"); exit(1) }
print("wrote \(files.count) frames to \(mp4URL.lastPathComponent) and \(kept.count) to \(gifURL.lastPathComponent)")
