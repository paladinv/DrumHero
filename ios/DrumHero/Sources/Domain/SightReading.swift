import Foundation

struct SightSettings: Codable, Equatable {
    var level = LearnerLevel.beginner
    var bpm = 80
    var bars = 10
    var meter = "4/4"
    var mixedMeters = false
    var mixedSubdivisions = false
    var tempoShape = "steady"
    var articulationFocus: String? = nil
    var dynamicsFocus = false
    var rudimentFocus: String? = nil
    var triplets = false
    var snareOnly = false
    var focusVoice = "mixed"
    var focusRhythm = "mixed"
    var style = "varied"
    var density = "balanced"
    var meters: [String] { level == .beginner ? ["4/4"] : level == .intermediate ? ["4/4", "3/4", "2/4", "6/8"] : ["4/4", "3/4", "2/4", "5/4", "6/8", "7/8", "9/8", "12/8"] }
    func bars(forDuration seconds: Int) -> Int {
        let beatsPerBar = mixedMeters ? meters.map(Self.beatsPerBar).reduce(0, +) / Double(meters.count) : Self.beatsPerBar(meter)
        return max(1, min(80, Int(ceil(Double(seconds) * Double(bpm) / (60 * beatsPerBar)))))
    }
    static func numerator(_ meter: String) -> Int { Int(meter.split(separator: "/").first ?? "4") ?? 4 }
    static func denominator(_ meter: String) -> Int { Int(meter.split(separator: "/").dropFirst().first ?? "4") ?? 4 }
    static func beatsPerBar(_ meter: String) -> Double { Double(numerator(meter) * 4) / Double(max(1, denominator(meter))) }
    static func groupStarts(_ meter: String) -> [Double] {
        switch meter { case "2/4", "3/4": [0]; case "4/4": [0, 2]; case "5/4": [0, 3]; case "6/8": [0, 1.5]; case "7/8": [0, 1, 2]; case "9/8": [0, 1.5, 3]; case "12/8": [0, 1.5, 3, 4.5]; default: [0] }
    }
    static func grouping(_ meter: String) -> String {
        switch meter { case "2/4": "2"; case "3/4": "3"; case "4/4": "2+2"; case "5/4": "3+2"; case "6/8": "3+3"; case "7/8": "2+2+3"; case "9/8": "3+3+3"; case "12/8": "3+3+3+3"; default: meter }
    }
    var countAccentBeats: [Double] { Self.groupStarts(meter) }
    var normalized: Self {
        var result = self
        result.bpm = max(40, min(200, bpm))
        result.bars = max(1, min(80, bars))
        if !meters.contains(meter) { result.meter = "4/4" }
        result.mixedMeters = level != .beginner && mixedMeters && result.bars > 1
        let articulations = ["closed-hat", "open-hat", "pedal-hat", "foot-splash", "ride", "crash", "rimshot", "side-stick"]
        result.articulationFocus = level != .beginner && articulationFocus.map { articulations.contains($0) } == true ? articulationFocus : nil
        result.dynamicsFocus = level == .advanced && dynamicsFocus
        result.rudimentFocus = level == .advanced && ["flam", "drag", "buzz-roll", "double-stroke", "paradiddle", "six-stroke-roll", "paradiddle-diddle", "ratamacue", "flam-accent"].contains(rudimentFocus ?? "") ? rudimentFocus : nil
        result.mixedSubdivisions = level == .advanced && mixedSubdivisions && !result.mixedMeters && Self.denominator(result.meter) == 4 && result.rudimentFocus == nil && !["quintuplets", "septuplets"].contains(focusRhythm)
        result.tempoShape = result.bars > 1 && ["steady", "accelerando", "ritardando"].contains(tempoShape) ? tempoShape : "steady"
        if result.rudimentFocus != nil { result.mixedMeters = false; result.snareOnly = true; result.focusVoice = "snare"; result.style = "varied" }
        result.triplets = level == .advanced && triplets && Self.denominator(result.meter) == 4 && !result.mixedMeters && !result.mixedSubdivisions && result.rudimentFocus == nil
        result.snareOnly = level == .beginner && snareOnly
        if result.snareOnly { result.focusVoice = "snare" }
        else if !["mixed", "kick", "snare", "hihat", "tom", "crash"].contains(focusVoice) { result.focusVoice = "mixed" }
        let rhythmAvailable = ["mixed", "quarters", "eighths"].contains(focusRhythm)
            || focusRhythm == "sixteenths" && level != .beginner
            || focusRhythm == "triplets" && level == .advanced && Self.denominator(result.meter) == 4 && !result.mixedMeters
            || ["quintuplets", "septuplets"].contains(focusRhythm) && level == .advanced && Self.denominator(result.meter) == 4 && !result.mixedMeters && result.rudimentFocus == nil
        if !rhythmAvailable { result.focusRhythm = "mixed" }
        let styles = level == .beginner ? ["varied", "rock"] : level == .intermediate ? ["varied", "rock", "fill", "half-time", "funk"] : ["varied", "rock", "shuffle", "fill", "half-time", "funk", "latin"]
        if !styles.contains(style) || style == "shuffle" && (Self.denominator(result.meter) == 8 || result.mixedMeters) { result.style = "varied" }
        if result.mixedMeters && result.focusRhythm == "triplets" { result.focusRhythm = "mixed" }
        if result.mixedSubdivisions { result.articulationFocus = nil; result.focusRhythm = "mixed"; result.style = "varied" }
        if ["quintuplets", "septuplets"].contains(result.focusRhythm) { result.mixedSubdivisions = false; result.triplets = false; result.style = "varied" }
        if (Self.denominator(result.meter) == 8 || result.mixedMeters && result.level == .advanced) && result.focusRhythm == "quarters" { result.focusRhythm = "eighths" }
        if result.style == "shuffle" && !["mixed", "triplets"].contains(result.focusRhythm) { result.focusRhythm = "mixed" }
        if !["light", "balanced", "dense"].contains(density) { result.density = "balanced" }
        return result
    }
    static func adaptiveNext(from settings: Self, accuracy: Int, timingSpreadMs: Int?) -> Self? {
        var next = settings
        if accuracy >= 88 && (timingSpreadMs.map { $0 <= 55 } ?? true) {
            if next.focusRhythm == "quarters" { next.focusRhythm = "eighths" }
            else if next.focusRhythm == "eighths" && next.level != .beginner { next.focusRhythm = "sixteenths" }
            else if next.focusRhythm == "sixteenths" && next.level == .advanced && SightSettings.denominator(next.meter) == 4 { next.focusRhythm = "triplets" }
            else if next.focusRhythm == "triplets" && next.level == .advanced && SightSettings.denominator(next.meter) == 4 { next.focusRhythm = "quintuplets" }
            else if next.focusRhythm == "quintuplets" && next.level == .advanced && SightSettings.denominator(next.meter) == 4 { next.focusRhythm = "septuplets" }
            else if next.style == "varied" && next.density == "light" { next.density = "balanced" }
            else if next.style == "varied" && next.density == "balanced" { next.density = "dense" }
            else if next.bpm < 200 { next.bpm = min(200, next.bpm + 5) }
            else { return nil }
        } else if accuracy < 75 || (timingSpreadMs.map { $0 > 95 } ?? false) {
            if next.style == "varied" && next.density == "dense" { next.density = "balanced" }
            else if next.style == "varied" && next.density == "balanced" { next.density = "light" }
            else if next.bpm > 40 { next.bpm = max(40, next.bpm - 5) }
            else { return nil }
        } else { return nil }
        return next.normalized
    }
    static func adaptivePreviewSeconds(current: Int, accuracy: Int, timingSpreadMs: Int?) -> Int? {
        if accuracy >= 88 && (timingSpreadMs.map { $0 <= 55 } ?? true) { return current > 0 ? (current == 10 ? 5 : 0) : nil }
        if accuracy < 75 || (timingSpreadMs.map { $0 > 95 } ?? false) { return current < 10 ? (current == 0 ? 5 : 10) : nil }
        return nil
    }
    private enum CodingKeys: String, CodingKey { case level, bpm, bars, meter, mixedMeters, mixedSubdivisions, tempoShape, articulationFocus, dynamicsFocus, rudimentFocus, triplets, snareOnly, focusVoice, focusRhythm, style, density }
    init(level: LearnerLevel = .beginner, bpm: Int = 80, bars: Int = 10, meter: String = "4/4", mixedMeters: Bool = false, mixedSubdivisions: Bool = false, tempoShape: String = "steady", articulationFocus: String? = nil, dynamicsFocus: Bool = false, rudimentFocus: String? = nil, triplets: Bool = false, snareOnly: Bool = false, focusVoice: String = "mixed", focusRhythm: String = "mixed", style: String = "varied", density: String = "balanced") {
        self.level = level; self.bpm = bpm; self.bars = bars; self.meter = meter
        self.mixedMeters = mixedMeters
        self.mixedSubdivisions = mixedSubdivisions; self.tempoShape = tempoShape
        self.articulationFocus = articulationFocus
        self.dynamicsFocus = dynamicsFocus
        self.rudimentFocus = rudimentFocus
        self.triplets = triplets; self.snareOnly = snareOnly; self.focusVoice = focusVoice
        self.focusRhythm = focusRhythm; self.style = style; self.density = density
    }
    init(from decoder: Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        level = try values.decodeIfPresent(LearnerLevel.self, forKey: .level) ?? .beginner
        bpm = try values.decodeIfPresent(Int.self, forKey: .bpm) ?? 80
        bars = try values.decodeIfPresent(Int.self, forKey: .bars) ?? 2
        meter = try values.decodeIfPresent(String.self, forKey: .meter) ?? "4/4"
        mixedMeters = try values.decodeIfPresent(Bool.self, forKey: .mixedMeters) ?? false
        mixedSubdivisions = try values.decodeIfPresent(Bool.self, forKey: .mixedSubdivisions) ?? false
        tempoShape = try values.decodeIfPresent(String.self, forKey: .tempoShape) ?? "steady"
        articulationFocus = try values.decodeIfPresent(String.self, forKey: .articulationFocus)
        dynamicsFocus = try values.decodeIfPresent(Bool.self, forKey: .dynamicsFocus) ?? false
        rudimentFocus = try values.decodeIfPresent(String.self, forKey: .rudimentFocus)
        triplets = try values.decodeIfPresent(Bool.self, forKey: .triplets) ?? false
        snareOnly = try values.decodeIfPresent(Bool.self, forKey: .snareOnly) ?? false
        focusVoice = try values.decodeIfPresent(String.self, forKey: .focusVoice) ?? "mixed"
        focusRhythm = try values.decodeIfPresent(String.self, forKey: .focusRhythm) ?? "mixed"
        style = try values.decodeIfPresent(String.self, forKey: .style) ?? "varied"
        density = try values.decodeIfPresent(String.self, forKey: .density) ?? "balanced"
    }
    func encode(to encoder: Encoder) throws {
        var values = encoder.container(keyedBy: CodingKeys.self)
        try values.encode(level, forKey: .level); try values.encode(bpm, forKey: .bpm); try values.encode(bars, forKey: .bars)
        try values.encode(meter, forKey: .meter); try values.encode(mixedMeters, forKey: .mixedMeters); try values.encode(mixedSubdivisions, forKey: .mixedSubdivisions); try values.encode(tempoShape, forKey: .tempoShape); try values.encode(articulationFocus, forKey: .articulationFocus); try values.encode(dynamicsFocus, forKey: .dynamicsFocus); try values.encode(rudimentFocus, forKey: .rudimentFocus); try values.encode(triplets, forKey: .triplets); try values.encode(snareOnly, forKey: .snareOnly)
        try values.encode(focusVoice, forKey: .focusVoice); try values.encode(focusRhythm, forKey: .focusRhythm); try values.encode(style, forKey: .style); try values.encode(density, forKey: .density)
    }
}
struct SightExercise: Codable {
    var version = 1
    var seed: UInt32
    var settings: SightSettings
    var subdivision: Int
    var beatsPerBar: Double
    var stepsPerBar: Int
    var barMeters: [String]? = nil
    var beatSubdivisions: [Int]? = nil
    var hits: [PatternHit]
    var sourceLabel: String? = nil
    var portableValid: Bool {
        let meterRowsValid = barMeters == nil || barMeters?.count == settings.bars && barMeters?.allSatisfy { settings.meters.contains($0) } == true
        guard (1...8).contains(version), settings == settings.normalized,
              (!settings.mixedMeters || version >= 2), (settings.articulationFocus == nil || version >= 3),
              (!settings.dynamicsFocus || version >= 4), (settings.rudimentFocus == nil || version >= 5),
              (!settings.mixedSubdivisions || version >= 6), meterRowsValid,
              [4, 8, 12, 16, 20, 28, 48].contains(subdivision),
              abs(beatsPerBar - SightSettings.beatsPerBar(settings.meter)) < 0.0001,
              stepsPerBar == Int((beatsPerBar * Double(subdivision) / 4).rounded()),
              !hits.isEmpty, hits.count <= 10_000,
              hits.allSatisfy({ $0.step >= 0 && $0.step < totalSteps && DrumVoice.allCases.contains($0.instrument) }) else { return false }
        if subdivision == 48 {
            guard let beatSubdivisions, beatSubdivisions.count == Int(totalBeats.rounded()), beatSubdivisions.allSatisfy({ [8, 12, 16].contains($0) }) else { return false }
            for hit in hits {
                let beat = hit.step / 12, slot = hit.step % 12, grid = beatSubdivisions[beat]
                if slot % (12 / (grid / 4)) != 0 { return false }
            }
        } else if beatSubdivisions != nil { return false }
        if Set(hits.map { "\($0.step)/\($0.instrument.rawValue)" }).count != hits.count
            || Set(hits.map(\.step)).contains(where: { step in hits.filter { $0.step == step }.count > 3 }) { return false }
        if version == 6 && subdivision != 48 || settings.focusRhythm == "quintuplets" && (version != 7 || subdivision != 20) || settings.focusRhythm == "septuplets" && (version != 8 || subdivision != 28) || version == 7 && (settings.focusRhythm != "quintuplets" || subdivision != 20) || version == 8 && (settings.focusRhythm != "septuplets" || subdivision != 28) { return false }
        return true
    }
    var meters: [String] { barMeters?.count == settings.bars ? barMeters! : Array(repeating: settings.meter, count: settings.bars) }
    var totalBeats: Double { meters.map(SightSettings.beatsPerBar).reduce(0, +) }
    var totalSteps: Int { meters.map { Int((SightSettings.beatsPerBar($0) * Double(subdivision) / 4).rounded()) }.reduce(0, +) }
    var barBeatStarts: [Double] { var result: [Double] = []; var start = 0.0; for meter in meters { result.append(start); start += SightSettings.beatsPerBar(meter) }; return result }
    var barStepStarts: [Int] { var result: [Int] = []; var start = 0; for meter in meters { result.append(start); start += Int((SightSettings.beatsPerBar(meter) * Double(subdivision) / 4).rounded()) }; return result }
    func meterForBar(_ bar: Int) -> String { meters[max(0, min(meters.count - 1, bar))] }
    func beatsForBar(_ bar: Int) -> Double { SightSettings.beatsPerBar(meterForBar(bar)) }
    func stepsForBar(_ bar: Int) -> Int { Int((beatsForBar(bar) * Double(subdivision) / 4).rounded()) }
    func startStepForBar(_ bar: Int) -> Int { barStepStarts[max(0, min(barStepStarts.count - 1, bar))] }
    func startBeatForBar(_ bar: Int) -> Double { barBeatStarts[max(0, min(barBeatStarts.count - 1, bar))] }
    func barIndex(forBeat beat: Double) -> Int {
        guard !barBeatStarts.isEmpty else { return 0 }
        return max(0, min(settings.bars - 1, barBeatStarts.lastIndex(where: { $0 <= beat }) ?? 0))
    }
    func bpm(forBar bar: Int) -> Int {
        let base = settings.bpm
        let end = settings.tempoShape == "accelerando" ? min(200, base + 20) : settings.tempoShape == "ritardando" ? max(40, base - 20) : base
        let progress = settings.bars <= 1 ? 0.0 : Double(max(0, min(settings.bars - 1, bar))) / Double(settings.bars - 1)
        return Int((Double(base) + Double(end - base) * progress).rounded())
    }
    func time(atBeat beat: Double) -> TimeInterval {
        var elapsed = 0.0
        for bar in 0..<settings.bars {
            let length = beatsForBar(bar), local = beat - startBeatForBar(bar), tempo = Double(bpm(forBar: bar))
            if local <= 0 { return elapsed }
            if local <= length { return elapsed + local * 60 / tempo }
            elapsed += length * 60 / tempo
        }
        return elapsed
    }
    func beat(atTime time: TimeInterval) -> Double {
        var elapsed = max(0, time), beatStart = 0.0
        for bar in 0..<settings.bars {
            let beats = beatsForBar(bar), tempo = Double(bpm(forBar: bar)), duration = beats * 60 / tempo
            if elapsed <= duration || bar == settings.bars - 1 { return beatStart + min(beats, elapsed * tempo / 60) }
            elapsed -= duration; beatStart += beats
        }
        return totalBeats
    }
    func time(atStep step: Int) -> TimeInterval {
        let bar = max(0, min(settings.bars - 1, barStepStarts.lastIndex(where: { $0 <= step }) ?? 0))
        let local = step - startStepForBar(bar)
        return time(atBeat: startBeatForBar(bar) + Double(local) * 4 / Double(subdivision))
    }
    func grid(forStep step: Int) -> Int? {
        guard subdivision == 48, let beatSubdivisions, !beatSubdivisions.isEmpty else { return nil }
        return beatSubdivisions[max(0, min(beatSubdivisions.count - 1, step / 12))]
    }
    var duration: TimeInterval { time(atBeat: totalBeats) }
    var stepDuration: TimeInterval { 60 / Double(settings.bpm) * 4 / Double(subdivision) }
    var fingerprint: String {
        let meterSignature = meters.allSatisfy { $0 == meters.first } ? (meters.first ?? settings.meter) : meters.joined(separator: "-")
        return "\(meterSignature):\(subdivision):\(settings.rudimentFocus ?? ""):\(settings.tempoShape):\(beatSubdivisions?.map { String($0) }.joined(separator: "-") ?? ""):" + hits.map { "\($0.step)/\($0.instrument.rawValue)/\($0.accent ? 1 : 0)\($0.articulation.map { "/\($0)" } ?? "")\($0.sticking.map { "/\($0)" } ?? "")\($0.midiArticulationTarget.map { "/\($0)" } ?? "")\($0.velocityTarget.map { "/v\($0)" } ?? "")" }.joined(separator: ",")
    }
    var pattern: PracticePattern { PracticePattern(id: "sight-v\(version)-\(seed)", name: sourceLabel ?? "Sight reading", level: settings.level, description: "Read and play", subdivision: subdivision, beats: totalBeats, defaultBpm: settings.bpm, tempoRange: [40, 200], hits: hits) }
    func repeatingBar(_ sourceBar: Int) -> Self {
        let bar = min(settings.bars - 1, max(0, sourceBar))
        let start = startStepForBar(bar), length = stepsForBar(bar), meter = meterForBar(bar)
        let sourceHits = hits.filter { $0.step >= start && $0.step < start + length }.map { hit in
            var copy = hit; copy.step -= start; return copy
        }
        var repeated = sourceHits
        repeated += sourceHits.map { hit in var copy = hit; copy.step += length; return copy }
        repeated.sort { $0.step != $1.step ? $0.step < $1.step : DrumVoice.allCases.firstIndex(of: $0.instrument)! < DrumVoice.allCases.firstIndex(of: $1.instrument)! }
        var drillSettings = settings; drillSettings.bars = 2; drillSettings.meter = meter; drillSettings.mixedMeters = false
        let beatStart = Int(startBeatForBar(bar).rounded()), beatCount = Int(beatsForBar(bar).rounded())
        let sourceGrid = beatSubdivisions.map { Array($0[beatStart..<min($0.count, beatStart + beatCount)]) }
        let drillGrid = sourceGrid.map { $0 + $0 }
        drillSettings.mixedSubdivisions = drillGrid != nil
        let version = drillSettings.focusRhythm == "quintuplets" ? 7 : drillSettings.focusRhythm == "septuplets" ? 8 : drillSettings.mixedSubdivisions ? 6 : drillSettings.rudimentFocus != nil ? 5 : drillSettings.dynamicsFocus ? 4 : drillSettings.articulationFocus == nil ? 1 : 3
        return Self(version: version, seed: seed, settings: drillSettings, subdivision: subdivision, beatsPerBar: SightSettings.beatsPerBar(meter), stepsPerBar: length, barMeters: [meter, meter], beatSubdivisions: drillGrid, hits: repeated, sourceLabel: sourceLabel)
    }
    func repeatingRange(_ startBar: Int, _ endBar: Int, repeats: Int = 2) -> Self {
        let start = min(settings.bars - 1, max(0, startBar)), count = min(4, max(2, repeats))
        let end = min(settings.bars - 1, max(start, min(endBar, start + 80 / count - 1)))
        let rangeBars = end - start + 1, sourceOffset = startStepForBar(start), rangeEnd = startStepForBar(end) + stepsForBar(end), rangeSteps = rangeEnd - sourceOffset
        let sourceMeters = Array(meters[start...end])
        let sourceHits = hits.filter { $0.step >= sourceOffset && $0.step < sourceOffset + rangeSteps }.map { hit in var copy = hit; copy.step -= sourceOffset; return copy }
        var repeated: [PatternHit] = []
        for repetition in 0..<count { repeated += sourceHits.map { hit in var copy = hit; copy.step += repetition * rangeSteps; return copy } }
        repeated.sort { $0.step != $1.step ? $0.step < $1.step : DrumVoice.allCases.firstIndex(of: $0.instrument)! < DrumVoice.allCases.firstIndex(of: $1.instrument)! }
        var drillSettings = settings; drillSettings.bars = rangeBars * count
        let repeatedMeters = Array(repeating: sourceMeters, count: count).flatMap { $0 }
        drillSettings.meter = repeatedMeters.first ?? settings.meter; drillSettings.mixedMeters = Set(repeatedMeters).count > 1
        let sourceBeatStart = Int(startBeatForBar(start).rounded()), sourceBeatEnd = Int((startBeatForBar(end) + beatsForBar(end)).rounded())
        let sourceGrid = beatSubdivisions.map { Array($0[sourceBeatStart..<min($0.count, sourceBeatEnd)]) }
        let drillGrid = sourceGrid.map { source in (0..<count).flatMap { _ in source } }
        drillSettings.mixedSubdivisions = drillGrid != nil && Set(repeatedMeters).count == 1
        let version = drillSettings.focusRhythm == "quintuplets" ? 7 : drillSettings.focusRhythm == "septuplets" ? 8 : drillSettings.mixedSubdivisions ? 6 : drillSettings.rudimentFocus != nil ? 5 : drillSettings.dynamicsFocus ? 4 : drillSettings.articulationFocus != nil ? 3 : drillSettings.mixedMeters ? 2 : 1
        return Self(version: version, seed: seed, settings: drillSettings.normalized, subdivision: subdivision, beatsPerBar: SightSettings.beatsPerBar(repeatedMeters.first ?? settings.meter), stepsPerBar: Int((SightSettings.beatsPerBar(repeatedMeters.first ?? settings.meter) * Double(subdivision) / 4).rounded()), barMeters: repeatedMeters, beatSubdivisions: drillGrid, hits: repeated, sourceLabel: sourceLabel)
    }
    static func fromPattern(_ pattern: PracticePattern, settings: SightSettings, seed: UInt32) -> Self? {
        let supportedMeters = ["12/8", "9/8", "7/8", "6/8", "5/4", "4/4", "3/4", "2/4"]
        guard let meter = pattern.meter, supportedMeters.contains(where: { meter.hasPrefix($0) }), [4, 8, 12, 16, 20, 28].contains(pattern.subdivision) else { return nil }
        let normalizedMeter = supportedMeters.first { meter.hasPrefix($0) }!
        if SightSettings.denominator(normalizedMeter) == 8 && pattern.subdivision % 8 != 0 { return nil }
        if [20, 28].contains(pattern.subdivision) && (pattern.level != .advanced || SightSettings.denominator(normalizedMeter) != 4) { return nil }
        let beats = SightSettings.beatsPerBar(normalizedMeter)
        let steps = Int((beats * Double(pattern.subdivision) / 4).rounded())
        let sourceBars = Int(((pattern.beats + 0.00001) / beats).rounded(.down))
        guard sourceBars > 0, steps > 0 else { return nil }
        let bars = min(settings.bars, sourceBars), choices = max(1, sourceBars - bars + 1), offset = Int(seed % UInt32(choices)) * steps
        let hits = pattern.hits.filter { DrumVoice.allCases.contains($0.instrument) && $0.step >= offset && $0.step < offset + bars * steps }.map { hit in var copy = hit; copy.step -= offset; return copy }.sorted { $0.step != $1.step ? $0.step < $1.step : DrumVoice.allCases.firstIndex(of: $0.instrument)! < DrumVoice.allCases.firstIndex(of: $1.instrument)! }
        guard !hits.isEmpty else { return nil }
        var config = settings; config.level = pattern.level; config.meter = normalizedMeter; config.bars = bars; config.bpm = max(40, min(200, settings.bpm)); config.mixedMeters = false; config.mixedSubdivisions = false; config.articulationFocus = nil; config.rudimentFocus = nil
        config.focusRhythm = pattern.subdivision == 4 ? "quarters" : pattern.subdivision == 8 ? "eighths" : pattern.subdivision == 12 && pattern.level == .advanced && SightSettings.denominator(normalizedMeter) == 4 ? "triplets" : pattern.subdivision == 16 && pattern.level != .beginner ? "sixteenths" : pattern.subdivision == 20 ? "quintuplets" : pattern.subdivision == 28 ? "septuplets" : "mixed"
        config = config.normalized
        var resultHits = hits
        applyDynamicsTargets(&resultHits, settings: config.normalized)
        return Self(version: config.focusRhythm == "quintuplets" ? 7 : config.focusRhythm == "septuplets" ? 8 : config.dynamicsFocus ? 4 : config.articulationFocus == nil ? 1 : 3, seed: seed, settings: config.normalized, subdivision: pattern.subdivision, beatsPerBar: beats, stepsPerBar: steps, hits: resultHits, sourceLabel: String(pattern.name.prefix(160)))
    }
    static func fromTemplate(_ template: SightCustomTemplate, settings: SightSettings, seed: UInt32) -> Self {
        var config = settings
        let hasMixedGrid = template.subdivision == 48
        config.level = template.level; config.meter = template.meter; config.mixedMeters = false; config.mixedSubdivisions = hasMixedGrid
        config.articulationFocus = nil; config.rudimentFocus = nil; config.bars = max(1, min(80, settings.bars))
        config.focusRhythm = hasMixedGrid ? "mixed" : template.subdivision == 4 ? "quarters" : template.subdivision == 8 ? "eighths" : template.subdivision == 12 && template.level == .advanced && SightSettings.denominator(template.meter) == 4 ? "triplets" : template.subdivision == 16 && template.level != .beginner ? "sixteenths" : template.subdivision == 20 ? "quintuplets" : template.subdivision == 28 ? "septuplets" : "mixed"
        config = config.normalized
        let stepsPerBar = hasMixedGrid ? Int(template.beats.rounded()) * 12 : Int((template.beats * Double(template.subdivision) / 4).rounded())
        let phraseBars = template.bars ?? 1, phraseSteps = stepsPerBar * phraseBars
        var hits = (0..<Int(ceil(Double(config.bars) / Double(phraseBars)))).flatMap { repeatIndex in template.hits.map { hit in var copy = hit; copy.step += repeatIndex * phraseSteps; return copy } }
            .filter { $0.step < config.bars * stepsPerBar }
        let beatSubdivisions = hasMixedGrid ? Array((0..<Int(ceil(Double(config.bars) / Double(phraseBars)))).flatMap { _ in template.beatSubdivisions ?? [] }.prefix(config.bars * Int(template.beats.rounded()))) : nil
        applyDynamicsTargets(&hits, settings: config)
        return Self(version: hasMixedGrid ? 6 : config.focusRhythm == "quintuplets" ? 7 : config.focusRhythm == "septuplets" ? 8 : config.rudimentFocus != nil ? 5 : config.dynamicsFocus ? 4 : config.articulationFocus == nil ? 1 : 3, seed: seed, settings: config, subdivision: template.subdivision,
                    beatsPerBar: template.beats, stepsPerBar: stepsPerBar,
                    beatSubdivisions: beatSubdivisions,
                    hits: hits.sorted { $0.step != $1.step ? $0.step < $1.step : DrumVoice.allCases.firstIndex(of: $0.instrument)! < DrumVoice.allCases.firstIndex(of: $1.instrument)! }, sourceLabel: template.name)
    }
    static func generate(_ settings: SightSettings, seed: UInt32, previous: String? = nil) -> Self {
        let config = settings.normalized
        if config.mixedSubdivisions { return generateMixedSubdivisions(config, seed: seed, previous: previous) }
        if config.mixedMeters { return generateMixed(config, seed: seed, previous: previous) }
        var actualSeed = seed
        for attempt in 0...100 {
            var state = actualSeed
            func next(_ maximum: Int) -> Int { state = state &* 1664525 &+ 1013904223; return Int(Double(state) / 4294967296 * Double(maximum)) }
            let beats = SightSettings.beatsPerBar(config.meter)
        let subdivision = config.focusRhythm == "quintuplets" ? 20 : config.focusRhythm == "septuplets" ? 28 : config.style == "shuffle" ? 12 : config.focusRhythm == "quarters" ? 4 : config.focusRhythm == "eighths" ? 8 : config.focusRhythm == "sixteenths" ? 16 : config.focusRhythm == "triplets" ? 12 : config.triplets ? 12 : config.level == .beginner ? (actualSeed % 2 == 0 ? 4 : 8) : 16
            let steps = Int((beats * Double(subdivision) / 4).rounded())
            let unit = subdivision / 4
            let baseTemplates = subdivision == 4 ? [[0], [0], [], [0]] : subdivision == 8 ? [[0], [0, 1], [1], []] : subdivision == 12 ? [[0, 1, 2], [0, 2], [1], []] : subdivision == 20 ? [[0], [0, 2], [1, 3], [0, 2, 4], [2, 4], []] : subdivision == 28 ? [[0], [0, 2, 4], [1, 3, 5], [0, 2, 4, 6], [0, 3, 6], []] : [[0, 2], [0, 3], [1, 2], [0, 1, 3], [2], []]
            let templates: [[Int]] = config.density == "balanced" ? baseTemplates : subdivision == 4 ? baseTemplates
                : subdivision == 8 ? (config.density == "light" ? [[0], [0], [], [0]] : [[0, 1], [0, 1], [1], [0]])
                : subdivision == 12 ? (config.density == "light" ? [[0], [0], [2], []] : [[0, 1, 2], [0, 2], [1, 2], [0, 1, 2]])
                : subdivision == 20 || subdivision == 28 ? (config.density == "light" ? [[0], [0], [unit / 2], []] : Array(baseTemplates.prefix(4)))
                : (config.density == "light" ? [[0], [0, 2], [2], []] : [[0, 1, 2, 3], [0, 2, 3], [0, 1, 3], [1, 2, 3]])
            var hits: [PatternHit] = []
            for bar in 0..<config.bars {
                if let rudiment = config.rudimentFocus {
                    let start = bar * steps
                    let sequence: [String] = switch rudiment {
                    case "paradiddle": ["R", "L", "R", "R", "L", "R", "L", "L"]
                    case "six-stroke-roll": ["R", "L", "L", "R", "R", "L"]
                    case "paradiddle-diddle": ["R", "L", "R", "R", "L", "L"]
                    case "ratamacue": ["R", "L", "R", "L", "R", "L"]
                    case "flam-accent": ["R", "L", "R", "L"]
                    case "double-stroke": ["R", "R", "L", "L"]
                    default: ["R", "R", "L", "L"]
                    }
                    let offsets = rudiment == "double-stroke" ? [0, 1, 4, 5] : sequence.indices.map { $0 * steps / sequence.count }
                    for (index, offset) in offsets.enumerated() {
                        let articulation = rudiment == "flam" || rudiment == "flam-accent" && index % 2 == 0 ? "flam" : rudiment == "drag" || rudiment == "ratamacue" && index == 0 ? "drag" : rudiment == "buzz-roll" ? "buzz" : nil
                        let accent = ["six-stroke-roll", "paradiddle-diddle", "ratamacue"].contains(rudiment) && (index == 0 || index == 3) || rudiment == "flam-accent" && index % 2 == 0
                        hits.append(PatternHit(step: start + min(steps - 1, offset), instrument: .snare, accent: accent, articulation: articulation, sticking: sequence[index % sequence.count]))
                    }
                    continue
                }
                if ["half-time", "funk", "latin"].contains(config.style) {
                    let beatsInBar = Int(ceil(beats)), offbeat = unit / 2
                    let handVoice = DrumVoice(rawValue: config.focusVoice).flatMap { $0 == .kick || $0 == .hihat ? nil : $0 } ?? .snare
                    for beat in 0..<beatsInBar {
                        let base = beat * unit
                        if base >= steps { continue }
                        let hats = subdivision == 4 ? [0] : config.style == "latin" ? [0, max(1, unit - 1)] : [0, offbeat]
                        if config.focusVoice == "mixed" || config.focusVoice == "hihat" {
                            for offset in hats where base + offset < steps { hits.append(PatternHit(step: bar * steps + base + offset, instrument: .hihat, accent: offset == 0 && beat % 2 == 0)) }
                        }
                        let kickBeats = config.style == "half-time" ? [0] : config.style == "funk" ? [0, 2] : [0, max(1, beatsInBar - 1)]
                        let snareBeats = config.style == "half-time" ? [2] : config.style == "funk" ? [1, 3] : [1, max(1, beatsInBar - 1)]
                        let includeKick = config.focusVoice == "mixed" || config.focusVoice == "kick"
                        let includeHand = config.focusVoice == "mixed" || config.focusVoice != "kick" && config.focusVoice != "hihat"
                        if includeKick && kickBeats.contains(beat) { hits.append(PatternHit(step: bar * steps + base, instrument: .kick, accent: beat == 0)) }
                        if includeKick && config.style == "funk" && beat == min(3, beatsInBar - 1) && offbeat > 0 && base + offbeat < steps { hits.append(PatternHit(step: bar * steps + base + offbeat, instrument: .kick)) }
                        if includeHand && snareBeats.contains(beat) { hits.append(PatternHit(step: bar * steps + base, instrument: handVoice, accent: beat == 1 || beat == 3)) }
                        if includeHand && config.style == "latin" && beat == min(2, beatsInBar - 1) && offbeat > 0 && base + offbeat < steps { hits.append(PatternHit(step: bar * steps + base + offbeat, instrument: handVoice)) }
                    }
                    continue
                }
                if ["rock", "shuffle", "fill"].contains(config.style) {
                    let beatsInBar = Int(ceil(beats))
                    let hats = subdivision == 4 ? [0] : [0, 2]
                    let kickBeats = config.meter == "7/8" ? [0, 2] : beatsInBar >= 5 ? [0, 3] : [0, 2]
                    let snareBeats = config.meter == "7/8" ? [1, 3] : beatsInBar >= 5 ? [2, 4] : [1, 3]
                    let handVoice = DrumVoice(rawValue: config.focusVoice).flatMap { $0 == .kick || $0 == .hihat ? nil : $0 } ?? .snare
                    for beat in 0..<beatsInBar {
                        let base = beat * unit
                        if base >= steps { continue }
                        let fillTail = config.style == "fill" && bar == config.bars - 1 && beat >= max(0, beatsInBar - 2)
                        if config.focusVoice == "mixed" || config.focusVoice == "hihat" {
                            for offset in hats where base + offset < steps { hits.append(PatternHit(step: bar * steps + base + offset, instrument: .hihat)) }
                        }
                        if fillTail {
                            let offsets = subdivision == 4 ? [0] : subdivision == 12 ? [0, 2] : [0, 1, 2, 3]
                            for offset in offsets {
                                let step = bar * steps + base + offset
                                let fillVoice = config.focusVoice == "mixed" ? (offset % 2 == 1 ? DrumVoice.tom : .snare) : DrumVoice(rawValue: config.focusVoice) ?? .snare
                                if step < (bar + 1) * steps && !hits.contains(where: { $0.step == step && $0.instrument == fillVoice }) { hits.append(PatternHit(step: step, instrument: fillVoice, accent: offset == 0)) }
                            }
                            continue
                        }
                        if kickBeats.contains(beat) && (config.focusVoice == "mixed" || config.focusVoice == "kick") { hits.append(PatternHit(step: bar * steps + base, instrument: .kick, accent: beat == 0)) }
                        if snareBeats.contains(beat) && (config.focusVoice == "mixed" || config.focusVoice != "kick" && config.focusVoice != "hihat") { hits.append(PatternHit(step: bar * steps + base, instrument: handVoice, accent: beat == 1 || beat == 3)) }
                    }
                    continue
                }
                var beat = 0
                while Double(beat) < beats {
                    let template = templates[next(templates.count)]
                    for offset in template {
                        let local = beat * unit + offset
                        if local >= steps { continue }
                        let step = bar * steps + local
                        var voice = DrumVoice(rawValue: config.focusVoice) ?? .snare
                        if config.focusVoice == "mixed" && !config.snareOnly { voice = config.level == .advanced ? DrumVoice.allCases[1 + next(4)] : next(3) == 0 ? .snare : .hihat }
                        let accent = config.level != .beginner && next(4) == 0
                        hits.append(PatternHit(step: step, instrument: voice, accent: accent))
                        if config.focusVoice == "mixed" && !config.snareOnly && offset == 0 && next(3) == 0 { hits.append(PatternHit(step: step, instrument: .kick)) }
                    }
                    beat += 1
                }
                if !hits.contains(where: { $0.step >= bar * steps }) { hits.append(PatternHit(step: bar * steps, instrument: DrumVoice(rawValue: config.focusVoice) ?? .snare)) }
            }
            Self.applyArticulationTargets(&hits, settings: config, starts: (0..<config.bars).map { $0 * steps }, lengths: Array(repeating: steps, count: config.bars))
            Self.applyDynamicsTargets(&hits, settings: config)
            hits.sort { $0.step != $1.step ? $0.step < $1.step : DrumVoice.allCases.firstIndex(of: $0.instrument)! < DrumVoice.allCases.firstIndex(of: $1.instrument)! }
            let version = config.focusRhythm == "quintuplets" ? 7 : config.focusRhythm == "septuplets" ? 8 : config.rudimentFocus != nil ? 5 : config.dynamicsFocus ? 4 : config.articulationFocus == nil ? 1 : 3
            let exercise = Self(version: version, seed: actualSeed, settings: config, subdivision: subdivision, beatsPerBar: beats, stepsPerBar: steps, hits: hits)
            if previous == nil || previous != exercise.fingerprint || attempt == 100 { return exercise }
            actualSeed = actualSeed &+ 1
        }
        preconditionFailure("Bounded generation must return")
    }
    private static func generateMixedSubdivisions(_ config: SightSettings, seed: UInt32, previous: String?) -> Self {
        var actualSeed = seed
        let beatsPerBar = SightSettings.beatsPerBar(config.meter)
        let integerBeats = Int(beatsPerBar.rounded())
        let stepsPerBar = integerBeats * 12
        let grids = [8, 12, 16]
        let templates: [Int: [[Int]]] = [
            8: config.density == "light" ? [[0], [0], [1], []] : [[0], [0, 1], [1], []],
            12: config.density == "light" ? [[0], [0, 2], [2], []] : [[0, 2], [0, 1, 2], [1], []],
            16: config.density == "light" ? [[0], [0, 2], [2], []] : [[0, 2], [0, 1, 3], [1, 2], [3], []]
        ]
        for attempt in 0...100 {
            var state = actualSeed
            func next(_ maximum: Int) -> Int {
                state = state &* 1664525 &+ 1013904223
                return Int(Double(state) / 4_294_967_296 * Double(maximum))
            }
            var beatSubdivisions: [Int] = []
            var hits: [PatternHit] = []
            for bar in 0..<config.bars {
                let barStart = bar * stepsPerBar
                for beat in 0..<integerBeats {
                    let subdivision = grids[next(grids.count)]
                    beatSubdivisions.append(subdivision)
                    let slotSpacing = 48 / subdivision
                    let chosen = templates[subdivision]![next(templates[subdivision]!.count)]
                    for slot in chosen {
                        let step = barStart + beat * 12 + slot * slotSpacing
                        let atStep = hits.filter { $0.step == step }
                        let instrument: DrumVoice
                        if config.focusVoice != "mixed" { instrument = DrumVoice(rawValue: config.focusVoice) ?? .snare }
                        else if config.snareOnly { instrument = .snare }
                        else { instrument = DrumVoice.allCases[next(DrumVoice.allCases.count)] }
                        guard atStep.count < 3, !atStep.contains(where: { $0.instrument == instrument }) else { continue }
                        var note = PatternHit(step: step, instrument: instrument, accent: beat == 0 && slot == 0 && bar % 2 == 0)
                        note.sightSubdivision = subdivision
                        hits.append(note)
                        if config.focusVoice == "mixed", !config.snareOnly, slot == 0, next(4) == 0, atStep.count < 2,
                           !hits.contains(where: { $0.step == step && $0.instrument == .kick }) {
                            var kick = PatternHit(step: step, instrument: .kick)
                            kick.sightSubdivision = subdivision
                            hits.append(kick)
                        }
                    }
                }
                if !hits.contains(where: { $0.step >= barStart && $0.step < barStart + stepsPerBar }) {
                    var fallback = PatternHit(step: barStart, instrument: config.focusVoice == "mixed" ? .snare : (DrumVoice(rawValue: config.focusVoice) ?? .snare))
                    fallback.sightSubdivision = beatSubdivisions[bar * integerBeats]
                    hits.append(fallback)
                }
            }
            Self.applyArticulationTargets(&hits, settings: config, starts: (0..<config.bars).map { $0 * stepsPerBar }, lengths: Array(repeating: stepsPerBar, count: config.bars))
            Self.applyDynamicsTargets(&hits, settings: config)
            hits.sort { $0.step != $1.step ? $0.step < $1.step : DrumVoice.allCases.firstIndex(of: $0.instrument)! < DrumVoice.allCases.firstIndex(of: $1.instrument)! }
            let exercise = Self(version: 6, seed: actualSeed, settings: config, subdivision: 48, beatsPerBar: beatsPerBar, stepsPerBar: stepsPerBar, beatSubdivisions: beatSubdivisions, hits: hits)
            if previous == nil || previous != exercise.fingerprint || attempt == 100 { return exercise }
            actualSeed &+= 1
        }
        preconditionFailure("Bounded mixed-subdivision generation must return")
    }
    private static func generateMixed(_ config: SightSettings, seed: UInt32, previous: String?) -> Self {
        var actualSeed = seed
        for retry in 0..<100 {
            var state = actualSeed
            func next(_ maximum: Int) -> Int {
                state = state &* 1664525 &+ 1013904223
                return Int(Double(state) / 4_294_967_296 * Double(maximum))
            }
            let choices = config.meters
            var barMeters = [config.meter]
            for bar in 1..<config.bars {
                let alternatives = choices.filter { $0 != barMeters[bar - 1] }
                barMeters.append(alternatives[next(alternatives.count)])
            }
            var hits: [PatternHit] = [], startStep = 0
            for (bar, meter) in barMeters.enumerated() {
                var barSettings = config; barSettings.meter = meter; barSettings.mixedMeters = false; barSettings.bars = 1
                let barSeed = actualSeed &+ UInt32(truncatingIfNeeded: UInt64(bar + 1) &* 0x9e3779b9)
                let phrase = generate(barSettings, seed: barSeed)
                hits += phrase.hits.map { hit in var copy = hit; copy.step += startStep; return copy }
                startStep += phrase.stepsPerBar
            }
            var firstSettings = config; firstSettings.mixedMeters = false; firstSettings.bars = 1
            let first = generate(firstSettings, seed: actualSeed)
            hits.sort { $0.step != $1.step ? $0.step < $1.step : DrumVoice.allCases.firstIndex(of: $0.instrument)! < DrumVoice.allCases.firstIndex(of: $1.instrument)! }
            Self.applyDynamicsTargets(&hits, settings: config)
            let version = config.rudimentFocus != nil ? 5 : config.dynamicsFocus ? 4 : config.articulationFocus == nil ? 2 : 3
            let exercise = Self(version: version, seed: actualSeed, settings: config, subdivision: first.subdivision, beatsPerBar: SightSettings.beatsPerBar(barMeters[0]), stepsPerBar: Int((SightSettings.beatsPerBar(barMeters[0]) * Double(first.subdivision) / 4).rounded()), barMeters: barMeters, hits: hits)
            if previous == nil || previous != exercise.fingerprint || retry == 99 { return exercise }
            actualSeed &+= 1
        }
        preconditionFailure("Bounded mixed-meter generation must return")
    }
    private static func articulationVoice(_ articulation: String) -> DrumVoice {
        if ["open-hat", "closed-hat", "pedal-hat", "foot-splash", "ride"].contains(articulation) { return .hihat }
        if ["rimshot", "side-stick"].contains(articulation) { return .snare }
        return .crash
    }
    private static func applyArticulationTargets(_ hits: inout [PatternHit], settings: SightSettings, starts: [Int], lengths: [Int]) {
        guard let articulation = settings.articulationFocus else { return }
        let voice = articulationVoice(articulation)
        for bar in starts.indices {
            let start = starts[bar], end = start + lengths[bar]
            if let index = hits.firstIndex(where: { $0.instrument == voice && $0.step >= start && $0.step < end }) {
                hits[index].midiArticulationTarget = articulation
                continue
            }
            for step in start..<end where hits.filter({ $0.step == step }).count < 3 {
                hits.append(PatternHit(step: step, instrument: voice, midiArticulationTarget: articulation))
                break
            }
        }
    }
    private static func applyDynamicsTargets(_ hits: inout [PatternHit], settings: SightSettings) {
        guard settings.dynamicsFocus else { return }
        for index in hits.indices {
            let voiceIndex = DrumVoice.allCases.firstIndex(of: hits[index].instrument) ?? 0
            let target = hits[index].accent ? 105 : (hits[index].step * 11 + voiceIndex * 7) % 7 == 0 ? 45 : 70
            hits[index].velocityTarget = target
            hits[index].ghost = target <= 50
        }
    }
    static func generateFresh(_ settings: SightSettings, seed: UInt32, recentFingerprints: [String]) -> Self {
        var candidate = seed
        let recent = Set(recentFingerprints.suffix(24))
        for _ in 0...32 {
            let exercise = generate(settings, seed: candidate)
            if !recent.contains(exercise.fingerprint) { return exercise }
            candidate = candidate &+ 1
        }
        return generate(settings, seed: candidate)
    }
    var accessibleDescription: String {
        let unitsPerBeat = subdivision / 4
        func label(_ bar: Int, _ localStep: Int) -> String {
            let beat = localStep / unitsPerBeat + 1
            let within = localStep % unitsPerBeat
            if subdivision == 48 {
                let grid = grid(forStep: startStepForBar(bar) + localStep) ?? 16
                let spacing = 48 / grid, slot = (within / spacing) + 1
                if grid == 8 { return slot == 1 ? "beat \(beat)" : "beat \(beat) and" }
                if grid == 12 { return "beat \(beat), triplet \(slot)" }
                return "beat \(beat), \(["", "e", "and", "a"][min(3, slot - 1)])"
            }
            if within == 0 { return "beat \(beat)" }
            if subdivision == 8 { return "beat \(beat) and" }
            if subdivision == 12 { return "beat \(beat), triplet \(within + 1)" }
            if subdivision == 20 { return "beat \(beat), quintuplet \(within + 1)" }
            if subdivision == 28 { return "beat \(beat), septuplet \(within + 1)" }
            return "beat \(beat), \(["", "e", "and", "a"][min(3, within)])"
        }
        return (0..<settings.bars).map { bar in
            let barStart = startStepForBar(bar), barSteps = stepsForBar(bar)
            let positions: [Int]
            if subdivision == 48 {
                positions = (0..<(Int(beatsForBar(bar).rounded()))).flatMap { beat in
                    let grid = grid(forStep: barStart + beat * 12) ?? 16
                    return (0..<(grid / 4)).map { beat * 12 + $0 * (48 / grid) }
                }
            } else { positions = Array(0..<barSteps) }
            let events = positions.map { localStep in
                let notes = hits.filter { $0.step == barStart + localStep }
                let content = notes.isEmpty ? "rest" : notes.map { "\($0.instrument.title)\($0.velocityTarget.map { $0 <= 50 ? ", ghost stroke" : $0 >= 100 ? ", accented stroke" : ", normal stroke" } ?? ($0.accent ? ", accent" : ""))\($0.midiArticulationTarget.map { ", \($0.replacingOccurrences(of: "-", with: " "))" } ?? "")" }.joined(separator: " and ")
                return "\(label(bar, localStep)): \(content)"
            }
            return "Bar \(bar + 1), \(meterForBar(bar)): \(events.joined(separator: "; "))."
        }.joined(separator: " ")
    }
}
struct SightAttempt: Codable, Identifiable {
    var id = UUID().uuidString
    var playedAt = Date()
    var version = 1
    var seed: UInt32
    var settings: SightSettings
    var source: String
    var inputProfile: String
    var classification: String
    var targetPlayback: Bool? = nil
    var score: Int
    var accuracy: Int
    var dynamicAccuracy: Int? = nil
    var rudimentAccuracy: Int? = nil
    var contextErrors: [SightContextError]? = nil
    var meanOffsetMs: Int?
    var misses: Int
    var extras: Int
    var fluency: [String: Int]? = nil
    var voiceScores: [String: Int]? = nil
    var sourceLabel: String? = nil
    var previewSeconds: Int? = nil
    var countInBars: Int? = nil
    var assignmentTitle: String? = nil
    var assignmentDueDate: String? = nil
    var assignmentMinimumAccuracy: Int? = nil
    var fingerprint: String? = nil
    var timingSpreadMs: Int? = nil
    var earlyHits: Int? = nil
    var lateHits: Int? = nil
    var pulseRecovery: Int? = nil
    var confidence: Int? = nil
    var inputCalibrated: Bool? = nil
    var inputCalibrationSpreadMs: Int? = nil
    var inputCalibrationAgeDays: Int? = nil
    var inputTimingCorrectionMs: Int? = nil
    var valid: Bool {
        (1...8).contains(version) && (!settings.mixedMeters || version >= 2) && (settings.articulationFocus == nil || version >= 3) && (!settings.dynamicsFocus || version >= 4) && (settings.rudimentFocus == nil || version >= 5) && (!settings.mixedSubdivisions || version >= 6) && (settings.focusRhythm != "quintuplets" || version == 7) && (settings.focusRhythm != "septuplets" || version == 8) && (version != 7 || settings.focusRhythm == "quintuplets") && (version != 8 || settings.focusRhythm == "septuplets") && settings == settings.normalized && ["keyboard", "touch", "midi", "audio-voices"].contains(source) && ["reading", "practice", "assisted"].contains(classification)
            && (targetPlayback != true || classification == "assisted") && (0...100).contains(score) && (0...100).contains(accuracy)
            && (meanOffsetMs == nil || (-100...100).contains(meanOffsetMs!)) && (timingSpreadMs == nil || (0...100).contains(timingSpreadMs!))
            && (dynamicAccuracy == nil || (0...100).contains(dynamicAccuracy!)) && (rudimentAccuracy == nil || (0...100).contains(rudimentAccuracy!)) && (contextErrors == nil || contextErrors!.count <= 5 && contextErrors!.allSatisfy(\.valid))
            && (pulseRecovery == nil || (0...100).contains(pulseRecovery!)) && (confidence == nil || (1...5).contains(confidence!))
            && (inputCalibrationSpreadMs == nil || (0...240).contains(inputCalibrationSpreadMs!)) && (inputCalibrationAgeDays == nil || (0...100000).contains(inputCalibrationAgeDays!))
            && (inputTimingCorrectionMs == nil || (-250...250).contains(inputTimingCorrectionMs!)) && (earlyHits == nil || (0...100000).contains(earlyHits!))
            && (lateHits == nil || (0...100000).contains(lateHits!)) && (fingerprint == nil || fingerprint!.count <= 20000)
            && (sourceLabel == nil || sourceLabel!.count <= 160) && (voiceScores == nil || voiceScores!.allSatisfy { ["kick", "snare", "hihat", "tom", "crash"].contains($0.key) && (0...100).contains($0.value) })
            && (0...100000).contains(misses) && (0...100000).contains(extras) && inputProfile.count <= 200
            && (fluency == nil || fluency!.values.allSatisfy { (0...100).contains($0) }) && (previewSeconds == nil || [0, 5, 10].contains(previewSeconds!))
            && (countInBars == nil || (0...2).contains(countInBars!)) && (assignmentTitle == nil || assignmentTitle!.count <= 80)
            && (assignmentDueDate == nil || SightAssignment.validDate(assignmentDueDate!)) && (assignmentMinimumAccuracy == nil || (50...100).contains(assignmentMinimumAccuracy!))
    }
}
struct SightContextError: Codable, Equatable {
    var context: String
    var count: Int
    var valid: Bool { ["after-rest", "barline-entry", "group-entry", "offbeat", "voice-change"].contains(context) && (0...100000).contains(count) }
}
struct SightCustomTemplate: Codable, Identifiable, Hashable {
    var id: String
    var name: String
    var level: LearnerLevel
    var meter: String
    var subdivision: Int
    var beats: Double
    var bars: Int? = nil
    var beatSubdivisions: [Int]? = nil
    var hits: [PatternHit]
    var createdAt: String
    var valid: Bool {
        let phraseBars = bars ?? 1
        let mixedGrid = subdivision == 48
        let allowedSubdivision = [4, 8, 12, 16, 20, 28, 48].contains(subdivision)
        let mixedGridValid = mixedGrid && level == .advanced && SightSettings.denominator(meter) == 4 && beatSubdivisions?.count == Int(beats.rounded()) * phraseBars && beatSubdivisions?.allSatisfy { [8, 12, 16].contains($0) } == true
        let subdivisionValid = mixedGrid ? mixedGridValid : allowedSubdivision && beatSubdivisions == nil && (subdivision != 20 && subdivision != 28 || level == .advanced && SightSettings.denominator(meter) == 4)
        let stepCount = mixedGrid ? Int(beats.rounded()) * 12 * phraseBars : Int((beats * Double(subdivision) / 4).rounded()) * phraseBars
        return !id.isEmpty && id.count <= 100 && !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && name.count <= 80 &&
        SightSettings(level: level, meter: meter).meters.contains(meter) && subdivisionValid &&
        !(level == .beginner && (subdivision == 12 || subdivision == 16)) && !(level != .advanced && subdivision == 12) && !(SightSettings.denominator(meter) == 8 && subdivision % 8 != 0) &&
        abs(beats - SightSettings.beatsPerBar(meter)) < 0.0001 && [1, 2, 4].contains(phraseBars) && (1...480).contains(hits.count) &&
        parsePortableTemplateDate(createdAt) && hits.allSatisfy { hit in
            guard hit.step >= 0 && hit.step < stepCount else { return false }
            if !mixedGrid { return true }
            let beat = hit.step / 12, slot = hit.step % 12, grid = beatSubdivisions?[beat] ?? 0
            return grid > 0 && slot % (12 / (grid / 4)) == 0
        } &&
        Set(hits.map { "\($0.step)/\($0.instrument.rawValue)" }).count == hits.count &&
        Set(hits.map(\.step)).allSatisfy { step in hits.filter { $0.step == step }.count <= 3 }
    }
    static func from(exercise: SightExercise, name: String, bars requestedBars: Int = 1) -> Self? {
        guard let meter = exercise.meters.first, exercise.portableValid, [4, 8, 12, 16, 20, 28, 48].contains(exercise.subdivision) else { return nil }
        let phraseBars = min(max(1, requestedBars), min(4, exercise.settings.bars))
        guard exercise.meters.prefix(phraseBars).allSatisfy({ $0 == meter }) else { return nil }
        let start = exercise.startStepForBar(0), end = start + (0..<phraseBars).map(exercise.stepsForBar).reduce(0, +)
        let hits = exercise.hits.filter { $0.step >= start && $0.step < end }.map { hit in var copy = hit; copy.step -= start; return copy }
        let phraseBeatCount = phraseBars * Int(SightSettings.beatsPerBar(meter).rounded())
        let phraseGrid = exercise.beatSubdivisions.map { Array($0.prefix(phraseBeatCount)) }
        let value = Self(id: UUID().uuidString.lowercased(), name: String(name.trimmingCharacters(in: .whitespacesAndNewlines).prefix(80)), level: exercise.settings.level,
                         meter: meter, subdivision: exercise.subdivision, beats: SightSettings.beatsPerBar(meter), bars: phraseBars, beatSubdivisions: phraseGrid, hits: hits, createdAt: ISO8601DateFormatter().string(from: .now))
        return value.valid ? value : nil
    }
}
struct SightPhrasePack: Codable {
    var version = 1
    var name: String
    var templates: [SightCustomTemplate]
    var valid: Bool { version == 1 && !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && name.count <= 80 && (1...20).contains(templates.count) && templates.allSatisfy(\.valid) }
}
private func parsePortableTemplateDate(_ value: String) -> Bool {
    let formatter = ISO8601DateFormatter()
    return formatter.date(from: value) != nil || { formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]; return formatter.date(from: value) != nil }()
}
enum SightAnalytics {
    static func rudimentAccuracy(exercise: SightExercise, rated: [RatedHit]) -> Int? {
        guard exercise.settings.rudimentFocus != nil else { return nil }
        var targets = 0, matched = 0
        for hit in exercise.hits where hit.sticking != nil {
            let strokes = hit.articulation == "flam" ? 2 : hit.articulation == "drag" ? 3 : hit.articulation == "buzz" ? 4 : 1
            targets += strokes
            matched += rated.filter { row in
                row.step == hit.step && row.instrument == hit.instrument && row.handTarget == hit.sticking &&
                    (row.rating == .great || row.rating == .good) && (row.handPlayed == nil || row.handPlayed == hit.sticking)
            }.count
        }
        guard targets > 0 else { return nil }
        return Int((Double(min(targets, matched)) * 100 / Double(targets)).rounded())
    }

    static func dynamicAccuracy(exercise: SightExercise, rated: [RatedHit]) -> Int? {
        guard exercise.settings.dynamicsFocus else { return nil }
        let targets = exercise.hits.filter { $0.velocityTarget != nil }
        guard !targets.isEmpty else { return nil }
        let correct = targets.filter { target in
            rated.contains { row in
                row.step == target.step && row.instrument == target.instrument &&
                    (row.rating == .great || row.rating == .good) && row.velocity != nil &&
                    abs((row.velocity ?? 0) - (target.velocityTarget ?? 0)) <= 18
            }
        }.count
        return Int((Double(correct) * 100 / Double(targets.count)).rounded())
    }

    static func contextErrors(exercise: SightExercise, rated: [RatedHit]) -> [SightContextError] {
        let errors = rated.filter { ($0.rating == .miss || $0.rating == .extra) && $0.step != nil }
        guard !errors.isEmpty else { return [] }
        let unitsPerBeat = max(1, exercise.subdivision / 4)
        var counts: [String: Int] = [:]
        for error in errors {
            let step = max(0, min(exercise.totalSteps - 1, error.step ?? 0))
            let bar = exercise.barIndex(forBeat: Double(step) * 4 / Double(exercise.subdivision))
            let local = step - exercise.startStepForBar(bar)
            let meter = exercise.meterForBar(bar)
            if local == 0 { counts["barline-entry", default: 0] += 1 }
            let groupStartSteps = Set(SightSettings.groupStarts(meter).map { Int(($0 * Double(unitsPerBeat)).rounded()) })
            if groupStartSteps.contains(local) { counts["group-entry", default: 0] += 1 }
            if local % unitsPerBeat != 0 { counts["offbeat", default: 0] += 1 }
            if local > 0 && !exercise.hits.contains(where: { $0.step == step - 1 }) { counts["after-rest", default: 0] += 1 }
            if let prior = exercise.hits.last(where: { $0.step < step }), prior.instrument != error.instrument { counts["voice-change", default: 0] += 1 }
        }
        return counts.map { SightContextError(context: $0.key, count: $0.value) }.sorted { $0.context < $1.context }
    }

    static func voiceScores(exercise: SightExercise, rated: [RatedHit]) -> [String: Int] {
        Dictionary(uniqueKeysWithValues: DrumVoice.allCases.compactMap { voice in
            let targets = exercise.hits.filter { $0.instrument == voice }
            guard !targets.isEmpty else { return nil }
            let matched = targets.filter { target in rated.contains { $0.step == target.step && $0.instrument == voice && ($0.rating == .great || $0.rating == .good) } }.count
            return (voice.rawValue, Int((Double(matched) * 100 / Double(targets.count)).rounded()))
        })
    }
    static func pulseRecovery(exercise: SightExercise, rated: [RatedHit]) -> Int? {
        let errors = rated.filter { $0.rating == .miss || $0.rating == .extra }.compactMap(\.step)
        guard !errors.isEmpty else { return nil }
        let stepsPerBeat = exercise.subdivision / 4
        var targets: [String: PatternHit] = [:]
        for error in errors {
            for target in exercise.hits where target.step > error && target.step <= error + stepsPerBeat * 2 {
                targets["\(target.step):\(target.instrument.rawValue)"] = target
            }
        }
        guard !targets.isEmpty else { return nil }
        var recovered = 0
        for target in targets.values {
            if rated.contains(where: { $0.step == target.step && $0.instrument == target.instrument && ($0.rating == .great || $0.rating == .good) }) { recovered += 1 }
        }
        return Int((Double(recovered) * 100 / Double(targets.count)).rounded())
    }

    static func supportedRhythms(level: LearnerLevel, meter: String) -> [String] {
        ["quarters", "eighths"] + (level == .beginner ? [] : ["sixteenths"]) + (level == .advanced && SightSettings.denominator(meter) == 4 ? ["triplets", "quintuplets", "septuplets"] : [])
    }

    static func leastPracticedSettings(current: SightSettings, history: [SightAttempt]) -> SightSettings {
        let candidates = current.meters.flatMap { meter in supportedRhythms(level: current.level, meter: meter).map { rhythm in
            var value = current; value.meter = meter; value.focusRhythm = rhythm; value.focusVoice = "mixed"; value.style = "varied"; value.density = "light"
            return value.normalized
        } }
        let ranked = candidates.map { setting -> (SightSettings, Int, String) in
            let matches = history.filter { $0.classification == "reading" && $0.settings.level == setting.level && $0.settings.meter == setting.meter && $0.settings.focusRhythm == setting.focusRhythm }
            return (setting, matches.count, matches.last?.playedAt.ISO8601Format() ?? "")
        }.sorted { $0.1 != $1.1 ? $0.1 < $1.1 : $0.2 < $1.2 }
        return ranked.first(where: { $0.0.meter != current.meter || $0.0.focusRhythm != current.focusRhythm })?.0 ?? ranked.first?.0 ?? current
    }

    static func varietySummary(_ history: [SightAttempt]) -> (attempts: Int, uniquePhrases: Int, meters: Int, rhythmSettings: Int, styles: Int) {
        let recent = history.filter { $0.classification == "reading" }.suffix(100)
        return (recent.count, Set(recent.map { $0.fingerprint ?? "\($0.settings.meter)|\($0.settings.focusRhythm)|\($0.settings.style)|\($0.seed)" }).count,
                Set(recent.map { $0.settings.meter }).count, Set(recent.map { "\($0.settings.meter)|\($0.settings.focusRhythm)" }).count, Set(recent.map { $0.settings.style }).count)
    }

    static func errorDrill(exercise: SightExercise, rated: [RatedHit], seed: UInt32, recent: [String], history: [SightAttempt] = []) -> (exercise: SightExercise, focus: String, voice: String) {
        let errors = rated.filter { ($0.rating == .miss || $0.rating == .extra) && $0.step != nil }
        let stepsPerBeat = exercise.subdivision / 4
        func rhythm(_ step: Int) -> String {
            let within = step % stepsPerBeat
            if within == 0 { return "quarters" }
            if exercise.subdivision == 12 { return "triplets" }
            if exercise.subdivision == 20 { return "quintuplets" }
            if exercise.subdivision == 28 { return "septuplets" }
            if exercise.subdivision == 8 { return "eighths" }
            return within % 2 == 0 ? "eighths" : "sixteenths"
        }
        var focusCounts: [String: Int] = [:], voiceCounts: [DrumVoice: Int] = [:]
        for error in errors {
            let step = error.step ?? 0
            let targetExists = exercise.hits.contains { $0.step == step }
            let focus = error.rating == .extra && !targetExists ? "rests" : step % stepsPerBeat != 0 ? "syncopation" : rhythm(step)
            focusCounts[focus, default: 0] += 1; voiceCounts[error.instrument, default: 0] += 1
        }
        var focus = focusCounts.max { $0.value < $1.value }?.key ?? "mixed"
        let recentReads = history.filter { $0.classification == "reading" && $0.settings.level == exercise.settings.level && $0.settings.meter == exercise.settings.meter }.suffix(5)
        if recentReads.count >= 2 {
            let recurrent = ["quarters", "eighths", "sixteenths", "triplets", "quintuplets", "septuplets", "syncopation", "rests"].compactMap { name -> (String, Int, Int)? in
                let values = recentReads.compactMap { $0.fluency?[name] }
                guard values.count >= 2 else { return nil }
                return (name, values.reduce(0, +) / values.count, values.count)
            }.filter { $0.1 <= 80 }.sorted { $0.1 < $1.1 }.first
            if let recurrent { focus = recurrent.0 }
        }
        let voice = voiceCounts.max { $0.value < $1.value }?.key.rawValue ?? "mixed"
        var settings = exercise.settings
        settings.bars = 2; settings.bpm = max(40, settings.bpm - 10); settings.focusVoice = voice; settings.density = "light"
        settings.focusRhythm = supportedRhythms(level: settings.level, meter: settings.meter).contains(focus) ? focus : "mixed"
        settings.style = focus == "syncopation" && settings.level != .beginner && SightSettings.denominator(settings.meter) == 4 ? "funk" : "varied"
        let normalized = settings.normalized
        return (SightExercise.generateFresh(normalized, seed: seed, recentFingerprints: recent), focus, voice)
    }

    static func goalPath(goal: SightGoal, history: [SightAttempt]) -> [SightSettings] {
        let target = SightSettings(level: goal.level, bpm: goal.bpm, meter: goal.meter, focusRhythm: goal.focusRhythm, style: "varied", density: "balanced").normalized
        let rhythms = supportedRhythms(level: target.level, meter: target.meter)
        let easier = rhythms[max(0, (rhythms.firstIndex(of: target.focusRhythm) ?? 0) - 1)]
        var groups: [String: (settings: SightSettings, rows: [SightAttempt], last: Date)] = [:]
        for row in history where row.classification == "reading" && row.settings.level == target.level {
            let key = "\(row.settings.meter)|\(row.settings.focusRhythm)"
            var group = groups[key] ?? (row.settings, [], .distantPast)
            group.rows.append(row); group.last = row.playedAt; groups[key] = group
        }
        let review = groups.values.filter { $0.settings.meter != target.meter || $0.settings.focusRhythm != target.focusRhythm }
            .min { a, b in
                let aa = Double(a.rows.reduce(0) { $0 + $1.accuracy }) / Double(max(1, a.rows.count))
                let ba = Double(b.rows.reduce(0) { $0 + $1.accuracy }) / Double(max(1, b.rows.count))
                return aa != ba ? aa < ba : a.last < b.last
            }?.settings
        var warmup = target; warmup.bpm = max(40, target.bpm - 15); warmup.focusRhythm = easier; warmup.density = "light"
        var build = target; build.bpm = max(40, target.bpm - 10); build.density = "light"
        var reviewSettings = review ?? warmup; reviewSettings.bpm = min(reviewSettings.bpm, target.bpm); reviewSettings.bars = 2; reviewSettings.style = "varied"; reviewSettings.density = "light"
        var stretch = target; stretch.bpm = target.bpm < 200 ? target.bpm + 5 : target.bpm; stretch.density = "dense"
        return [warmup.normalized, build.normalized, reviewSettings.normalized, target, stretch.normalized]
    }
}
struct SightPerformedHit: Equatable {
    var instrument: DrumVoice
    var at: TimeInterval
    var velocity: Int? = nil
    var sticking: String? = nil
}
struct SightAssignment: Codable {
    var version = 2
    var seed: UInt32
    var settings: SightSettings
    var title: String
    var dueDate: String?
    var minimumAccuracy: Int?
    var exercise: SightExercise? = nil
    var valid: Bool { (version == 1 || version == 2) && settings == settings.normalized && title.count <= 80 && (dueDate == nil || Self.validDate(dueDate!)) && (minimumAccuracy == nil || (50...100).contains(minimumAccuracy!)) && (version == 1 || exercise?.portableValid == true && exercise?.seed == seed && exercise?.settings == settings) }
    static func validDate(_ value: String) -> Bool {
        guard value.count == 10, value[value.index(value.startIndex, offsetBy: 4)] == "-", value[value.index(value.startIndex, offsetBy: 7)] == "-" else { return false }
        let formatter = DateFormatter(); formatter.calendar = Calendar(identifier: .gregorian); formatter.locale = Locale(identifier: "en_US_POSIX"); formatter.timeZone = TimeZone(secondsFromGMT: 0); formatter.dateFormat = "yyyy-MM-dd"; formatter.isLenient = false
        return formatter.date(from: value) != nil
    }
}
struct SightTeacherReportLine: Codable, Equatable {
    var bar: Int
    var voice: String
    var expected: Int
    var misses: Int
    var extras: Int
    var early: Int
    var late: Int
    var meanOffsetMs: Int?
    var valid: Bool { (1...80).contains(bar) && ["kick", "snare", "hihat", "tom", "crash"].contains(voice) && (0...1000).contains(expected) && [misses, extras, early, late].allSatisfy { (0...1000).contains($0) } && (meanOffsetMs == nil || (-1000...1000).contains(meanOffsetMs!)) }
}
enum SightTeacherReport {
    static func make(exercise: SightExercise, rated: [RatedHit]) -> [SightTeacherReportLine] {
        var rows: [SightTeacherReportLine] = []
        for bar in 0..<exercise.settings.bars {
            let start = exercise.startStepForBar(bar), end = start + exercise.stepsForBar(bar)
            for voice in DrumVoice.allCases {
                let expected = exercise.hits.filter { $0.instrument == voice && $0.step >= start && $0.step < end }.count
                let events = rated.filter { $0.instrument == voice && ($0.step ?? -1) >= start && ($0.step ?? -1) < end }
                if expected == 0 && events.isEmpty { continue }
                let offsets = events.compactMap(\.offsetMs)
                rows.append(SightTeacherReportLine(bar: bar + 1, voice: voice.rawValue, expected: expected,
                    misses: events.filter { $0.rating == .miss }.count, extras: events.filter { $0.rating == .extra }.count,
                    early: offsets.filter { $0 < -50 }.count, late: offsets.filter { $0 > 50 }.count,
                    meanOffsetMs: offsets.isEmpty ? nil : Int((Double(offsets.reduce(0, +)) / Double(offsets.count)).rounded())))
            }
        }
        return rows
    }
}
struct SightSubmission: Codable {
    var version = 1
    var title: String?
    var dueDate: String?
    var minimumAccuracy: Int?
    var meter: String
    var level: String
    var rhythm: String? = nil
    var bpm: Int
    var accuracy: Int
    var score: Int
    var classification: String
    var report: [SightTeacherReportLine]? = nil
    var valid: Bool { (version == 1 || version == 2) && (0...100).contains(accuracy) && (0...100).contains(score) && (40...200).contains(bpm) && (title == nil || title!.count <= 80) && (dueDate == nil || SightAssignment.validDate(dueDate!)) && (minimumAccuracy == nil || (50...100).contains(minimumAccuracy!)) && (version != 2 || report?.allSatisfy(\.valid) == true) }
}
struct SightLearningPathStep {
    let title: String
    let level: LearnerLevel
    let meter: String
    let rhythm: String
    var settings: SightSettings { SightSettings(level: level, bpm: 80, bars: 2, meter: meter, focusRhythm: rhythm) }
}
enum SightLearningPath {
    static let steps = [
        SightLearningPathStep(title: "Steady quarter notes", level: .beginner, meter: "4/4", rhythm: "quarters"),
        SightLearningPathStep(title: "Eighth-note pulse", level: .beginner, meter: "4/4", rhythm: "eighths"),
        SightLearningPathStep(title: "Three-beat measures", level: .intermediate, meter: "3/4", rhythm: "eighths"),
        SightLearningPathStep(title: "Sixteenth-note reading", level: .intermediate, meter: "4/4", rhythm: "sixteenths"),
        SightLearningPathStep(title: "Compound eighth grouping", level: .intermediate, meter: "6/8", rhythm: "eighths"),
        SightLearningPathStep(title: "Five-quarter grouping", level: .advanced, meter: "5/4", rhythm: "sixteenths"),
        SightLearningPathStep(title: "Seven-eighth grouping", level: .advanced, meter: "7/8", rhythm: "sixteenths")
    ]
    static func nextIndex(in history: [SightAttempt]) -> Int {
        steps.firstIndex { step in !history.contains { $0.classification == "reading" && $0.accuracy >= 80 && $0.settings.level == step.level && $0.settings.meter == step.meter && $0.settings.focusRhythm == step.rhythm } } ?? steps.count
    }
}
enum SightFluency {
    static func calculate(exercise: SightExercise, rated: [RatedHit]) -> [String: Int] {
        var totals: [String: Int] = [:], correct: [String: Int] = [:]
        func record(_ name: String, _ passed: Bool) { totals[name, default: 0] += 1; if passed { correct[name, default: 0] += 1 } }
        let perBeat = exercise.subdivision / 4
        func rhythm(_ step: Int) -> String {
            let position = step % perBeat
            if position == 0 { return "quarters" }
            if exercise.subdivision == 48 {
                switch exercise.grid(forStep: step) ?? 16 { case 8: return "eighths"; case 12: return "triplets"; default: return "sixteenths" }
            }
            if exercise.subdivision == 12 { return "triplets" }
            if exercise.subdivision == 20 { return "quintuplets" }
            if exercise.subdivision == 28 { return "septuplets" }
            if exercise.subdivision == 8 { return "eighths" }
            return position % 2 == 0 ? "eighths" : "sixteenths"
        }
        for target in exercise.hits {
            let row = rated.first { $0.step == target.step && $0.instrument == target.instrument && $0.rating != .miss && $0.rating != .extra }
            let passed = row?.rating == .great || row?.rating == .good
            record(rhythm(target.step), passed)
            if target.step % perBeat != 0 { record("syncopation", passed) }
        }
        let expected = Set(exercise.hits.map(\.step)), extras = Set(rated.filter { $0.rating == .extra }.compactMap(\.step))
        if exercise.totalSteps > 0 {
            let positions: [Int]
            if exercise.subdivision == 48 {
                positions = exercise.beatSubdivisions.map { grids in
                    grids.enumerated().flatMap { entry in (0..<(entry.element / 4)).map { entry.offset * 12 + $0 * (48 / entry.element) } }
                } ?? []
            } else { positions = Array(0..<exercise.totalSteps) }
            for step in positions where !expected.contains(step) { record("rests", !extras.contains(step)) }
        }
        return Dictionary(uniqueKeysWithValues: totals.map { ($0.key, Int((Double(correct[$0.key, default: 0]) * 100 / Double($0.value)).rounded())) })
    }
}
struct SightGoal: Codable, Equatable {
    var level = LearnerLevel.beginner
    var meter = "4/4"
    var bpm = 100
    var focusRhythm = "eighths"
    var accuracy = 85
    var targetReads = 5
    var valid: Bool {
        let rhythmAllowed = ["mixed", "quarters", "eighths"].contains(focusRhythm)
            || focusRhythm == "sixteenths" && level != .beginner
            || focusRhythm == "triplets" && level == .advanced && SightSettings.denominator(meter) == 4
            || ["quintuplets", "septuplets"].contains(focusRhythm) && level == .advanced && SightSettings.denominator(meter) == 4
        return bpm >= 40 && bpm <= 200 && (50...100).contains(accuracy) && (1...20).contains(targetReads)
            && SightSettings(level: level, meter: meter).meters.contains(meter) && rhythmAllowed
    }
    func contains(_ attempt: SightAttempt) -> Bool {
        attempt.classification == "reading" && attempt.accuracy >= accuracy && attempt.settings.level == level
            && attempt.settings.meter == meter && attempt.settings.bpm == bpm && attempt.settings.focusRhythm == focusRhythm
    }
}
enum SightHistory {
    // Native currently has one learner. Keep the learner key explicit for future profile support.
    static let key = "drumHero.sightReading.v1.default"
    static let goalKey = "drumHero.sightReadingGoal.v1.default"
    static let seenKey = "drumHero.sightReadingSeen.v1.default"
    static let portableTemplatesKey = "drumHero.sightReadingTemplates.portable.v1.default"
    static func merge(_ device: [SightAttempt], _ cloud: [SightAttempt]) -> [SightAttempt] {
        var byID: [String: SightAttempt] = [:]
        for attempt in cloud + device { byID[attempt.id] = attempt }
        return Array(byID.values.sorted { $0.playedAt < $1.playedAt }.suffix(100))
    }
    static func decodeCloud(_ rows: [[String: Any]]) -> [SightAttempt] {
        guard let data = try? JSONSerialization.data(withJSONObject: rows) else { return [] }
        let decoder = JSONDecoder(); decoder.dateDecodingStrategy = .iso8601
        return ((try? decoder.decode([SightAttempt].self, from: data)) ?? []).filter(\.valid)
    }
    static func encodeCloud(_ rows: [SightAttempt]) -> [[String: Any]] {
        let encoder = JSONEncoder(); encoder.dateEncodingStrategy = .iso8601
        guard let data = try? encoder.encode(Array(rows.suffix(100))),
              let value = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] else { return [] }
        return value
    }
    static func decodeCloudTemplates(_ rows: [[String: Any]]) -> [SightCustomTemplate] {
        guard let data = try? JSONSerialization.data(withJSONObject: rows) else { return [] }
        return Array(((try? JSONDecoder().decode([SightCustomTemplate].self, from: data)) ?? []).filter(\.valid).suffix(40))
    }
    static func encodeCloudTemplates(_ rows: [SightCustomTemplate]) -> [[String: Any]] {
        guard let data = try? JSONEncoder().encode(Array(rows.filter(\.valid).suffix(40))),
              let value = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] else { return [] }
        return value
    }
    static func decodeCloudGoal(_ value: Any?) -> SightGoal? {
        guard let value, JSONSerialization.isValidJSONObject(value), let data = try? JSONSerialization.data(withJSONObject: value),
              let goal = try? JSONDecoder().decode(SightGoal.self, from: data), goal.valid else { return nil }
        return goal
    }
    static func encodeCloudGoal(_ value: SightGoal?) -> [String: Any]? {
        guard let value, let data = try? JSONEncoder().encode(value), let result = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
        return result
    }
    static func read() -> [SightAttempt] { guard let data = UserDefaults.standard.data(forKey: key), let rows = try? JSONDecoder().decode([SightAttempt].self, from: data) else { return [] }; return Array(rows.filter(\.valid).suffix(100)) }
    static func write(_ rows: [SightAttempt]) throws { UserDefaults.standard.set(try JSONEncoder().encode(Array(rows.suffix(100))), forKey: key) }
    static func readSeen() -> [String] { (UserDefaults.standard.array(forKey: seenKey) as? [String] ?? []).filter { !$0.isEmpty && $0.count <= 20000 }.suffix(32).map { $0 } }
    static func remember(_ fingerprint: String) { var recent = readSeen().filter { $0 != fingerprint }; recent.append(String(fingerprint.prefix(20000))); UserDefaults.standard.set(Array(recent.suffix(32)), forKey: seenKey) }
    static func readGoal() -> SightGoal? { guard let data = UserDefaults.standard.data(forKey: goalKey), let value = try? JSONDecoder().decode(SightGoal.self, from: data), value.valid else { return nil }; return value }
    static func writeGoal(_ goal: SightGoal?) throws { if let goal { UserDefaults.standard.set(try JSONEncoder().encode(goal), forKey: goalKey) } else { UserDefaults.standard.removeObject(forKey: goalKey) } }
    static func readPortableTemplates() -> Data? { UserDefaults.standard.data(forKey: portableTemplatesKey) }
    static func writePortableTemplates(_ data: Data?) { if let data { UserDefaults.standard.set(data, forKey: portableTemplatesKey) } else { UserDefaults.standard.removeObject(forKey: portableTemplatesKey) } }
    static func readTemplates() -> [SightCustomTemplate] {
        guard let data = readPortableTemplates(), let rows = try? JSONDecoder().decode([SightCustomTemplate].self, from: data) else { return [] }
        return Array(rows.filter(\.valid).suffix(40))
    }
    static func writeTemplates(_ templates: [SightCustomTemplate]) throws {
        let valid = Array(templates.filter(\.valid).suffix(40))
        writePortableTemplates(try JSONEncoder().encode(valid))
    }
}
