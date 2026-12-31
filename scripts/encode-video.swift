// Turns a list of timed JPEG frames into a 30 fps H.264 MP4 with macOS's own encoder.
// Usage: swift scripts/encode-video.swift frames.txt out.mp4   (lines: <seconds>\t<path>)
import AVFoundation
import AppKit

let arguments = CommandLine.arguments
let frames = try String(contentsOfFile: arguments[1], encoding: .utf8)
    .split(separator: "\n")
    .map { line -> (seconds: Double, path: String) in
        let parts = line.split(separator: "\t", maxSplits: 1)
        return (Double(parts[0])!, String(parts[1]))
    }

func load(_ path: String) -> CGImage {
    NSImage(contentsOfFile: path)!.cgImage(forProposedRect: nil, context: nil, hints: nil)!
}

let first = load(frames[0].path)
let (width, height) = (first.width, first.height)
let out = URL(fileURLWithPath: arguments[2])
try? FileManager.default.removeItem(at: out)

let writer = try AVAssetWriter(outputURL: out, fileType: .mp4)
let input = AVAssetWriterInput(mediaType: .video, outputSettings: [
    AVVideoCodecKey: AVVideoCodecType.h264,
    AVVideoWidthKey: width,
    AVVideoHeightKey: height,
    AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: 500_000],
])
let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [
    kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32ARGB,
    kCVPixelBufferWidthKey as String: width,
    kCVPixelBufferHeightKey as String: height,
])
writer.shouldOptimizeForNetworkUse = true
writer.add(input)
guard writer.startWriting() else { fatalError("\(writer.error!)") }
writer.startSession(atSourceTime: .zero)

var buffer: CVPixelBuffer?
var shown = -1
var index = 0
var end = frames[0].seconds
let total = frames.reduce(0) { $0 + $1.seconds }
for tick in 0..<Int(total * 30) {
    let time = Double(tick) / 30
    while time >= end && index < frames.count - 1 {
        index += 1
        end += frames[index].seconds
    }
    if index != shown {
        CVPixelBufferPoolCreatePixelBuffer(nil, adaptor.pixelBufferPool!, &buffer)
        CVPixelBufferLockBaseAddress(buffer!, [])
        let context = CGContext(
            data: CVPixelBufferGetBaseAddress(buffer!), width: width, height: height, bitsPerComponent: 8,
            bytesPerRow: CVPixelBufferGetBytesPerRow(buffer!), space: CGColorSpaceCreateDeviceRGB(),
            bitmapInfo: CGImageAlphaInfo.noneSkipFirst.rawValue)!
        context.draw(load(frames[index].path), in: CGRect(x: 0, y: 0, width: width, height: height))
        CVPixelBufferUnlockBaseAddress(buffer!, [])
        shown = index
    }
    while !input.isReadyForMoreMediaData { usleep(1000) }
    guard adaptor.append(buffer!, withPresentationTime: CMTime(value: CMTimeValue(tick), timescale: 30)) else {
        fatalError("\(writer.error!)")
    }
}
input.markAsFinished()
let done = DispatchSemaphore(value: 0)
writer.finishWriting { done.signal() }
done.wait()
guard writer.status == .completed else { fatalError("\(writer.error!)") }
print(String(format: "%.0f s, %dx%d", total, width, height))
