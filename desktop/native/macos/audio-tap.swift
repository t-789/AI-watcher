import Foundation
import CoreAudio

// macOS Core Audio Process Tap 采集器（macOS 14.2+）
// 仅捕获目标浏览器进程的输出音频，实时在内存中重采样为 16kHz 单声道 Float32 PCM 输出到 stdout；
// 状态与告警事件以单行 JSON 输出到 stderr，绝不落盘任何音频文件。

func emitEvent(_ payload: [String: Any]) {
    if let data = try? JSONSerialization.data(withJSONObject: payload, options: []),
       var text = String(data: data, encoding: .utf8) {
        text.append("\n")
        if let out = text.data(using: .utf8) {
            FileHandle.standardError.write(out)
        }
    }
}

struct CliOptions {
    var browsers: [String] = [
        "com.google.Chrome",
        "com.google.Chrome.canary",
        "com.microsoft.edgemac",
        "org.chromium.Chromium",
        "com.brave.Browser",
        "company.thebrowser.Browser",
    ]
    var targetSampleRate: Double = 16000.0
    var checkOnly: Bool = false
}

func parseOptions() -> CliOptions {
    var opts = CliOptions()
    let args = CommandLine.arguments
    var i = 1
    while i < args.count {
        let arg = args[i]
        if arg == "--browsers", i + 1 < args.count {
            opts.browsers = args[i + 1]
                .split(separator: ",")
                .map { String($0).trimmingCharacters(in: .whitespacesAndNewlines) }
                .filter { !$0.isEmpty }
            i += 2
            continue
        }
        if arg == "--sample-rate", i + 1 < args.count, let sr = Double(args[i + 1]), sr >= 8000, sr <= 48000 {
            opts.targetSampleRate = sr
            i += 2
            continue
        }
        if arg == "--check-only" {
            opts.checkOnly = true
            i += 1
            continue
        }
        i += 1
    }
    return opts
}

@available(macOS 14.2, *)
func listAudioProcessObjects() -> [AudioObjectID] {
    var address = AudioObjectPropertyAddress(
        mSelector: kAudioHardwarePropertyProcessObjectList,
        mScope: kAudioObjectPropertyScopeGlobal,
        mElement: kAudioObjectPropertyElementMain
    )
    var dataSize: UInt32 = 0
    let sizeStatus = AudioObjectGetPropertyDataSize(
        AudioObjectID(kAudioObjectSystemObject),
        &address,
        0,
        nil,
        &dataSize
    )
    guard sizeStatus == noErr, dataSize > 0 else { return [] }
    let count = Int(dataSize) / MemoryLayout<AudioObjectID>.size
    var objects = [AudioObjectID](repeating: kAudioObjectUnknown, count: count)
    let status = AudioObjectGetPropertyData(
        AudioObjectID(kAudioObjectSystemObject),
        &address,
        0,
        nil,
        &dataSize,
        &objects
    )
    guard status == noErr else { return [] }
    return objects.filter { $0 != kAudioObjectUnknown }
}

@available(macOS 14.2, *)
func readProcessBundleID(_ obj: AudioObjectID) -> String {
    var address = AudioObjectPropertyAddress(
        mSelector: kAudioProcessPropertyBundleID,
        mScope: kAudioObjectPropertyScopeGlobal,
        mElement: kAudioObjectPropertyElementMain
    )
    var cfStr: Unmanaged<CFString>? = nil
    var dataSize = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
    let status = AudioObjectGetPropertyData(obj, &address, 0, nil, &dataSize, &cfStr)
    guard status == noErr, let unwrapped = cfStr?.takeRetainedValue() else { return "" }
    return unwrapped as String
}

@available(macOS 14.2, *)
func readProcessPID(_ obj: AudioObjectID) -> pid_t {
    var address = AudioObjectPropertyAddress(
        mSelector: kAudioProcessPropertyPID,
        mScope: kAudioObjectPropertyScopeGlobal,
        mElement: kAudioObjectPropertyElementMain
    )
    var pid: pid_t = 0
    var dataSize = UInt32(MemoryLayout<pid_t>.size)
    let status = AudioObjectGetPropertyData(obj, &address, 0, nil, &dataSize, &pid)
    return status == noErr ? pid : 0
}

@available(macOS 14.2, *)
func isProcessRunningOutput(_ obj: AudioObjectID) -> Bool {
    var address = AudioObjectPropertyAddress(
        mSelector: kAudioProcessPropertyIsRunningOutput,
        mScope: kAudioObjectPropertyScopeGlobal,
        mElement: kAudioObjectPropertyElementMain
    )
    var running: UInt32 = 0
    var dataSize = UInt32(MemoryLayout<UInt32>.size)
    let status = AudioObjectGetPropertyData(obj, &address, 0, nil, &dataSize, &running)
    return status == noErr && running != 0
}

@available(macOS 14.2, *)
func findMatchingProcesses(prefixes: [String]) -> [(obj: AudioObjectID, pid: pid_t, bundleId: String, running: Bool)] {
    let lowerPrefixes = prefixes.map { $0.lowercased() }
    var matched: [(AudioObjectID, pid_t, String, Bool)] = []
    for obj in listAudioProcessObjects() {
        let bundle = readProcessBundleID(obj)
        let lower = bundle.lowercased()
        let hit = !lower.isEmpty && lowerPrefixes.contains { prefix in
            lower == prefix || lower.hasPrefix(prefix + ".")
        }
        if hit {
            matched.append((obj, readProcessPID(obj), bundle, isProcessRunningOutput(obj)))
        }
    }
    return matched
}

@available(macOS 14.2, *)
func findUnsupportedBrowserBundles(prefixes: [String]) -> [String] {
    let whitelist = prefixes.map { $0.lowercased() }
    let knownOtherBrowsers = [
        "org.mozilla.firefox",
        "org.mozilla.firefoxdeveloperedition",
        "com.apple.safari",
        "com.operasoftware.opera",
        "com.vivaldi.vivaldi",
        "ai.zen-browser.zen",
    ]
    var found: [String] = []
    for obj in listAudioProcessObjects() {
        let bundle = readProcessBundleID(obj)
        let lower = bundle.lowercased()
        guard !lower.isEmpty else { continue }
        let isWhitelisted = whitelist.contains { prefix in
            lower == prefix || lower.hasPrefix(prefix + ".")
        }
        if isWhitelisted { continue }
        let isOtherBrowser = knownOtherBrowsers.contains { name in
            lower == name || lower.hasPrefix(name + ".")
        } || lower.contains("browser") || lower.contains("firefox") || lower.contains("opera") || lower.contains("vivaldi")
        if isOtherBrowser && isProcessRunningOutput(obj) {
            found.append(bundle)
        }
    }
    return found
}

// 线程安全内存环形字节队列（仅存放 16kHz mono float32 字节）
final class PcmRingBuffer {
    private let lock = NSLock()
    private let sem = DispatchSemaphore(value: 0)
    private var queue = Data()
    private let maxBytes: Int
    private var closed = false

    init(maxBytes: Int = 16000 * 4 * 4) {
        self.maxBytes = maxBytes
    }

    func push(_ chunk: [Float]) {
        guard !chunk.isEmpty else { return }
        lock.lock()
        if !closed {
            chunk.withUnsafeBytes { raw in
                queue.append(contentsOf: raw)
            }
            if queue.count > maxBytes {
                let overflow = queue.count - maxBytes
                queue.removeFirst(overflow - (overflow % 4))
            }
            sem.signal()
        }
        lock.unlock()
    }

    func popBlocking() -> Data? {
        while true {
            lock.lock()
            if !queue.isEmpty {
                let out = queue
                queue.removeAll(keepingCapacity: true)
                lock.unlock()
                return out
            }
            let isClosed = closed
            lock.unlock()
            if isClosed { return nil }
            _ = sem.wait(timeout: .now() + 0.1)
        }
    }

    func close() {
        lock.lock()
        closed = true
        lock.unlock()
        sem.signal()
    }
}

final class ResamplerState {
    var srcRate: Double = 48000.0
    var dstRate: Double = 16000.0
    var channels: Int = 2
    var isNonInterleaved: Bool = false
    var phase: Double = 0.0
    var prevInput: Float = 0.0
    var lpAlpha: Float = 0.25
    var lpState: Float = 0.0

    func configure(format: AudioStreamBasicDescription, targetRate: Double) {
        srcRate = format.mSampleRate > 0 ? format.mSampleRate : 48000.0
        dstRate = targetRate
        channels = max(1, Int(format.mChannelsPerFrame))
        isNonInterleaved = (format.mFormatFlags & kAudioFormatFlagIsNonInterleaved) != 0
        // 简单一阶低通抗混叠滤波系数（截止约 0.45 * dstRate）
        let rc = 1.0 / (2.0 * Double.pi * min(dstRate * 0.45, srcRate * 0.45))
        let dt = 1.0 / srcRate
        lpAlpha = Float(dt / (rc + dt))
    }

    func process(bufferList: UnsafePointer<AudioBufferList>) -> (samples: [Float], maxAbs: Float) {
        let abl = UnsafeMutableAudioBufferListPointer(UnsafeMutablePointer(mutating: bufferList))
        guard let first = abl.first, first.mData != nil, first.mDataByteSize >= 4 else {
            return ([], 0)
        }

        var mono: [Float] = []
        if isNonInterleaved || abl.count > 1 {
            let frames = Int(first.mDataByteSize) / MemoryLayout<Float>.size
            guard frames > 0 else { return ([], 0) }
            mono = [Float](repeating: 0, count: frames)
            let bufCount = abl.count
            let inv = 1.0 / Float(max(1, bufCount))
            for b in 0..<bufCount {
                guard let ptr = abl[b].mData?.assumingMemoryBound(to: Float.self) else { continue }
                let count = min(frames, Int(abl[b].mDataByteSize) / MemoryLayout<Float>.size)
                for f in 0..<count {
                    mono[f] += ptr[f] * inv
                }
            }
        } else {
            let ch = max(1, Int(first.mNumberChannels > 0 ? first.mNumberChannels : UInt32(channels)))
            let totalFloats = Int(first.mDataByteSize) / MemoryLayout<Float>.size
            let frames = totalFloats / ch
            guard frames > 0 else { return ([], 0) }
            mono = [Float](repeating: 0, count: frames)
            let ptr = first.mData!.assumingMemoryBound(to: Float.self)
            if ch == 1 {
                for f in 0..<frames {
                    mono[f] = ptr[f]
                }
            } else {
                let inv = 1.0 / Float(ch)
                for f in 0..<frames {
                    var sum: Float = 0
                    let base = f * ch
                    for c in 0..<ch {
                        sum += ptr[base + c]
                    }
                    mono[f] = sum * inv
                }
            }
        }

        var maxAbs: Float = 0
        for i in 0..<mono.count {
            let v = mono[i]
            let av = abs(v)
            if av > maxAbs { maxAbs = av }
            lpState += lpAlpha * (v - lpState)
            mono[i] = lpState
        }

        if abs(srcRate - dstRate) < 1.0 {
            return (mono, maxAbs)
        }

        let step = srcRate / dstRate
        var out: [Float] = []
        out.reserveCapacity(Int(Double(mono.count) / step) + 2)
        var pos = phase
        let n = mono.count
        while pos < Double(n) {
            let idx = Int(floor(pos))
            let frac = Float(pos - Double(idx))
            let s0 = idx < 0 ? prevInput : mono[idx]
            let s1 = idx + 1 < n ? mono[idx + 1] : mono[n - 1]
            out.append(s0 + (s1 - s0) * frac)
            pos += step
        }
        phase = pos - Double(n)
        if let last = mono.last {
            prevInput = last
        }
        return (out, maxAbs)
    }
}

@available(macOS 14.2, *)
final class TapSession {
    let targetSampleRate: Double
    let ring: PcmRingBuffer
    private var tapID: AudioObjectID = kAudioObjectUnknown
    private var aggregateID: AudioObjectID = kAudioObjectUnknown
    private var ioProcID: AudioDeviceIOProcID? = nil
    private let resampler = ResamplerState()
    private(set) var tappedPIDs: Set<pid_t> = []
    private let stateLock = NSLock()
    private var lastNonSilentAt: Date = Date()
    private var lastChunkAt: Date = Date()
    private var silenceWarned: Bool = false

    init(targetSampleRate: Double, ring: PcmRingBuffer) {
        self.targetSampleRate = targetSampleRate
        self.ring = ring
    }

    func start(processes: [(obj: AudioObjectID, pid: pid_t, bundleId: String, running: Bool)]) -> Bool {
        stop()
        let objects = processes.map { $0.obj }
        guard !objects.isEmpty else { return false }

        let desc = CATapDescription(stereoMixdownOfProcesses: objects)
        desc.uuid = UUID()
        desc.isPrivate = true
        desc.muteBehavior = .unmuted

        var newTapID: AudioObjectID = kAudioObjectUnknown
        let tapStatus = AudioHardwareCreateProcessTap(desc, &newTapID)
        guard tapStatus == noErr, newTapID != kAudioObjectUnknown else {
            emitEvent(["event": "error", "code": "tap_create_failed", "status": Int(tapStatus)])
            return false
        }
        tapID = newTapID

        let aggUID = "com.aiwatcher.audiotap.\(UUID().uuidString)"
        let aggDesc: [String: Any] = [
            kAudioAggregateDeviceUIDKey: aggUID,
            kAudioAggregateDeviceNameKey: "AIWatcherProcessTap",
            kAudioAggregateDeviceIsPrivateKey: true,
            kAudioAggregateDeviceIsStackedKey: false,
            kAudioAggregateDeviceTapAutoStartKey: true,
            kAudioAggregateDeviceTapListKey: [
                [
                    kAudioSubTapUIDKey: desc.uuid.uuidString,
                    kAudioSubTapDriftCompensationKey: true,
                ]
            ],
        ]

        var newAggID: AudioObjectID = kAudioObjectUnknown
        let aggStatus = AudioHardwareCreateAggregateDevice(aggDesc as CFDictionary, &newAggID)
        guard aggStatus == noErr, newAggID != kAudioObjectUnknown else {
            AudioHardwareDestroyProcessTap(newTapID)
            tapID = kAudioObjectUnknown
            emitEvent(["event": "error", "code": "aggregate_create_failed", "status": Int(aggStatus)])
            return false
        }
        aggregateID = newAggID

        var fmt = AudioStreamBasicDescription()
        var fmtSize = UInt32(MemoryLayout<AudioStreamBasicDescription>.size)
        var fmtAddr = AudioObjectPropertyAddress(
            mSelector: kAudioDevicePropertyStreamFormat,
            mScope: kAudioObjectPropertyScopeInput,
            mElement: kAudioObjectPropertyElementMain
        )
        let fmtStatus = AudioObjectGetPropertyData(aggregateID, &fmtAddr, 0, nil, &fmtSize, &fmt)
        if fmtStatus == noErr {
            resampler.configure(format: fmt, targetRate: targetSampleRate)
        } else {
            var fallback = AudioStreamBasicDescription()
            fallback.mSampleRate = 48000
            fallback.mChannelsPerFrame = 2
            resampler.configure(format: fallback, targetRate: targetSampleRate)
        }

        var procID: AudioDeviceIOProcID? = nil
        let ioStatus = AudioDeviceCreateIOProcIDWithBlock(&procID, aggregateID, nil) { [weak self] _, inInputData, _, _, _ in
            guard let self = self else { return }
            let result = self.resampler.process(bufferList: inInputData)
            if !result.samples.isEmpty {
                self.ring.push(result.samples)
            }
            self.recordAudioActivity(maxAbs: result.maxAbs)
        }
        guard ioStatus == noErr, let validProc = procID else {
            stop()
            emitEvent(["event": "error", "code": "ioproc_create_failed", "status": Int(ioStatus)])
            return false
        }
        ioProcID = validProc

        let startStatus = AudioDeviceStart(aggregateID, validProc)
        guard startStatus == noErr else {
            stop()
            emitEvent(["event": "error", "code": "device_start_failed", "status": Int(startStatus)])
            return false
        }

        tappedPIDs = Set(processes.map { $0.pid })
        stateLock.lock()
        lastNonSilentAt = Date()
        lastChunkAt = Date()
        silenceWarned = false
        stateLock.unlock()

        emitEvent([
            "event": "started",
            "pids": processes.map { Int($0.pid) },
            "src_sample_rate": resampler.srcRate,
            "target_sample_rate": targetSampleRate,
        ])
        return true
    }

    private func recordAudioActivity(maxAbs: Float) {
        let now = Date()
        stateLock.lock()
        lastChunkAt = now
        if maxAbs > 1e-6 {
            lastNonSilentAt = now
            if silenceWarned {
                silenceWarned = false
                stateLock.unlock()
                emitEvent(["event": "audio_active"])
                return
            }
        }
        stateLock.unlock()
    }

    func checkSilenceWarning() {
        stateLock.lock()
        let now = Date()
        let receiving = now.timeIntervalSince(lastChunkAt) < 1.5
        let silentSec = now.timeIntervalSince(lastNonSilentAt)
        let shouldWarn = receiving && !silenceWarned && silentSec >= 4.0
        if shouldWarn { silenceWarned = true }
        stateLock.unlock()
        if shouldWarn {
            emitEvent(["event": "silence_warning", "reason": "permission_or_muted"])
        }
    }

    func stop() {
        if aggregateID != kAudioObjectUnknown {
            if let proc = ioProcID {
                AudioDeviceStop(aggregateID, proc)
                AudioDeviceDestroyIOProcID(aggregateID, proc)
                ioProcID = nil
            }
            AudioHardwareDestroyAggregateDevice(aggregateID)
            aggregateID = kAudioObjectUnknown
        }
        if tapID != kAudioObjectUnknown {
            AudioHardwareDestroyProcessTap(tapID)
            tapID = kAudioObjectUnknown
        }
        tappedPIDs.removeAll()
    }
}

func main() {
    let opts = parseOptions()
    guard #available(macOS 14.2, *) else {
        emitEvent([
            "event": "error",
            "code": "unsupported_os",
            "message": "需要 macOS 14.2 或更高版本以支持进程音频回环",
        ])
        exit(2)
    }

    if opts.checkOnly {
        let matched = findMatchingProcesses(prefixes: opts.browsers)
        let out: [String: Any] = [
            "ok": true,
            "platform": "darwin",
            "api": "core_audio_process_tap",
            "sample_rate": opts.targetSampleRate,
            "matched_processes": matched.map { ["pid": Int($0.pid), "bundle_id": $0.bundleId, "running": $0.running] },
        ]
        if let data = try? JSONSerialization.data(withJSONObject: out, options: []),
           let text = String(data: data, encoding: .utf8) {
            print(text)
        }
        exit(0)
    }

    var shouldExit = false
    signal(SIGINT, SIG_IGN)
    signal(SIGTERM, SIG_IGN)
    let sigintSrc = DispatchSource.makeSignalSource(signal: SIGINT, queue: .main)
    let sigtermSrc = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)

    let ring = PcmRingBuffer()
    let session = TapSession(targetSampleRate: opts.targetSampleRate, ring: ring)

    let cleanupAndExit = {
        shouldExit = true
        session.stop()
        ring.close()
        exit(0)
    }
    sigintSrc.setEventHandler(handler: cleanupAndExit)
    sigtermSrc.setEventHandler(handler: cleanupAndExit)
    sigintSrc.resume()
    sigtermSrc.resume()

    DispatchQueue.global(qos: .userInitiated).async {
        let stdout = FileHandle.standardOutput
        while let data = ring.popBlocking() {
            stdout.write(data)
        }
    }

    DispatchQueue.global(qos: .utility).async {
        var announcedWaiting = false
        var announcedUnsupported = false
        while !shouldExit {
            let matched = findMatchingProcesses(prefixes: opts.browsers)
            if matched.isEmpty {
                if !session.tappedPIDs.isEmpty {
                    session.stop()
                }
                let unsupported = findUnsupportedBrowserBundles(prefixes: opts.browsers)
                if !unsupported.isEmpty {
                    if !announcedUnsupported {
                        announcedUnsupported = true
                        announcedWaiting = false
                        emitEvent([
                            "event": "unsupported_browser",
                            "state": "unsupported",
                            "reason": "当前浏览器不支持本地语音增强",
                            "browsers": unsupported,
                        ])
                    }
                } else {
                    announcedUnsupported = false
                    if !announcedWaiting {
                        announcedWaiting = true
                        emitEvent(["event": "waiting_browser_audio"])
                    }
                }
                Thread.sleep(forTimeInterval: 0.5)
                continue
            }
            announcedWaiting = false
            announcedUnsupported = false
            let currentPIDs = Set(matched.map { $0.pid })
            if session.tappedPIDs != currentPIDs {
                _ = session.start(processes: matched)
            } else {
                session.checkSilenceWarning()
            }
            Thread.sleep(forTimeInterval: 1.5)
        }
    }

    RunLoop.main.run()
}

main()
