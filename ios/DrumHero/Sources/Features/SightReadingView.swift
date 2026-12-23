import SwiftUI
import Combine
import AVFoundation
import UIKit

@MainActor
final class SightReadingController: ObservableObject {
    enum Phase { case setup, preview, countIn, playing, results }
    @Published var phase = Phase.setup
    @Published var exercise: SightExercise?
    @Published var seconds = 10
    @Published var beat = 0.0
    @Published var countInBar = 1
    @Published var countInBeat = 1
    @Published var countInSyllable = "1"
    @Published var hapticCueIndex = 0
    @Published var hapticCueAccent = false
    @Published var reviewCursorBeat: Double?
    @Published var originalExerciseForDrill: SightExercise?
    @Published var result: PracticeResult?
    @Published var rated: [RatedHit] = []
    @Published var performedHits: [SightPerformedHit] = []
    @Published var history = SightHistory.read()
    @Published var sessionTotal = 0
    @Published var sessionIndex = 0
    @Published var sessionResults: [SightAttempt] = []
    @Published var sessionLabel = "Practice set"
    @Published var confidenceRecorded = true
    @Published var transferCheckSettings: SightSettings?
    @Published var transferCheck = false
    @Published var inputCalibrationSpreadMs: Int?
    @Published var inputCalibrated: Bool?
    @Published var inputTimingCorrectionMs: Int?
    @Published var assignment: SightAssignment?
    @Published var assignmentFeedback = ""
    @Published var importedTeacherReport: [SightTeacherReportLine]?
    @Published var message = "Ready"
    @Published var classification = "reading"
    @Published var liveHitMessage = ""
    @Published var referencing = false
    @Published var midiCalibrating = false
    @Published var assisted = false
    private var attempted = false
    private var practicePass = false
    private var liveFeedbackEnabled = false
    private var task: Task<Void, Never>?
    private let audio: any DrumAudioPlaying
    private let speech = AVSpeechSynthesizer()
    private var expected: [ExpectedHit] = []
    private var startAt = 0.0
    private var endAt = 0.0
    private var selectedSource = "touch"
    private var generation = 0
    private var currentPreviewSeconds = 10
    private var currentCountInBars = 1
    private var currentTargetPlayback = false
    private var currentInputProfile = ""
    private var currentInputCalibrationSpreadMs: Int?
    private var currentInputCalibrationAgeDays: Int?
    private var currentInputCalibrated: Bool?
    private var currentInputTimingCorrectionMs: Int?
    private var sightClickVoice: DrumVoice = .hihat
    private var groupedClickAccents = true
    private var confidenceAttemptID: String?
    private var sessionQueue: [SightExercise] = []
    private var midiCalibrationSource = ""
    private var midiCalibrationTargets: [TimeInterval] = []
    private var midiCalibrationOffsets: [Double] = []
    private var midiCalibrationNext = 0
    var active: Bool { midiCalibrating || phase == .preview || phase == .countIn || phase == .playing }
    var sessionQueueIsEmpty: Bool { sessionQueue.isEmpty }
    init(audio: any DrumAudioPlaying = DrumAudioService()) { self.audio = audio }
    func configureAudio(learner: Double, target: Double, click: Double) { audio.setSightMix(learner: Float(learner), target: Float(target), click: Float(click)) }
    func configureClick(voice: DrumVoice, groupedAccents: Bool) { sightClickVoice = voice; self.groupedClickAccents = groupedAccents }
    private var recentFingerprints: [String] { Array((history.suffix(24).map { $0.fingerprint ?? SightExercise.generate($0.settings, seed: $0.seed).fingerprint } + SightHistory.readSeen()).suffix(32)) }
    func fresh(_ settings: SightSettings, sourcePattern: PracticePattern? = nil, sourceTemplate: SightCustomTemplate? = nil) {
        stop()
        let seed = UInt32.random(in: .min ... .max)
        exercise = sourcePattern.flatMap { SightExercise.fromPattern($0, settings: settings, seed: seed) }
            ?? sourceTemplate.map { SightExercise.fromTemplate($0, settings: settings, seed: seed) }
            ?? SightExercise.generateFresh(settings, seed: seed, recentFingerprints: recentFingerprints)
        sessionQueue = []; sessionTotal = 0; sessionIndex = 0; sessionResults = []
        reviewCursorBeat = nil
        originalExerciseForDrill = nil; transferCheckSettings = nil; transferCheck = false; assignment = nil; assignmentFeedback = ""; attempted = false; assisted = false; result = nil; confidenceRecorded = true; rated = []; performedHits = []; phase = .setup; message = exercise?.sourceLabel.map { "Fresh excerpt from \($0) ready. Start to reveal notation." } ?? "New exercise ready. Start to reveal notation."
    }
    func startSession(_ settings: SightSettings, count: Int) {
        stop()
        let size = min(10, max(3, count))
        var fingerprints = recentFingerprints
        var seed = UInt32.random(in: .min ... .max)
        sessionQueue = (0..<size).map { _ in
            let phrase = SightExercise.generateFresh(settings, seed: seed, recentFingerprints: fingerprints)
            fingerprints.append(phrase.fingerprint); seed = seed &+ 1
            return phrase
        }
        sessionTotal = size; sessionIndex = 1; sessionResults = []; sessionLabel = "Practice set"
        reviewCursorBeat = nil
        exercise = sessionQueue.removeFirst(); originalExerciseForDrill = nil; transferCheckSettings = nil; transferCheck = false; assignment = nil
        attempted = false; assisted = false; result = nil; confidenceRecorded = true; rated = []; performedHits = []; phase = .setup
        message = "Session started: exercise 1 of \(size)."
    }
    func startGoalPath(_ goal: SightGoal) {
        stop()
        let settings = SightAnalytics.goalPath(goal: goal, history: history)
        var fingerprints = recentFingerprints, seed = UInt32.random(in: .min ... .max)
        sessionQueue = settings.map { setting in
            let phrase = SightExercise.generateFresh(setting, seed: seed, recentFingerprints: fingerprints)
            fingerprints.append(phrase.fingerprint); seed = seed &+ 1
            return phrase
        }
        sessionTotal = sessionQueue.count; sessionIndex = 1; sessionResults = []; sessionLabel = "Goal study path"
        exercise = sessionQueue.removeFirst(); originalExerciseForDrill = nil; transferCheckSettings = nil; transferCheck = false; assignment = nil
        attempted = false; assisted = false; result = nil; confidenceRecorded = true; rated = []; performedHits = []; phase = .setup
        message = "Five-step study path ready: warm-up, build, review, goal, and stretch."
    }
    func nextSessionExercise() {
        guard !sessionQueue.isEmpty else { return }
        stop(); exercise = sessionQueue.removeFirst(); sessionIndex += 1
        reviewCursorBeat = nil
        originalExerciseForDrill = nil; assignment = nil; attempted = false; assisted = false
        result = nil; confidenceRecorded = true; rated = []; performedHits = []; phase = .setup
        message = "Session exercise \(sessionIndex) of \(sessionTotal). Start when ready."
    }
    func createAssignmentCode(settings: SightSettings, title: String, dueDate: String, minimumAccuracy: Int, sourcePattern: PracticePattern? = nil, sourceTemplate: SightCustomTemplate? = nil) -> String? {
        let expectedSourceLabel = sourcePattern?.name ?? sourceTemplate?.name
        let keepsLoadedSnapshot = assignment?.exercise != nil && assignment?.exercise?.fingerprint == exercise?.fingerprint
        if exercise == nil || exercise?.settings != settings.normalized || (!keepsLoadedSnapshot && exercise?.sourceLabel != expectedSourceLabel) {
            fresh(settings, sourcePattern: sourcePattern, sourceTemplate: sourceTemplate)
        }
        guard let exercise, (50...100).contains(minimumAccuracy) else { return nil }
        let trimmedTitle = title.trimmingCharacters(in: .whitespacesAndNewlines)
        let value = SightAssignment(version: 2, seed: exercise.seed, settings: exercise.settings, title: String((trimmedTitle.isEmpty ? "Reading assignment" : trimmedTitle).prefix(80)), dueDate: dueDate.isEmpty ? nil : dueDate, minimumAccuracy: minimumAccuracy, exercise: exercise)
        guard value.valid, let data = try? JSONEncoder().encode(value) else { message = "Check the assignment title, due date, and target accuracy."; return nil }
        assignment = value
        return data.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }
    func loadAssignment(_ code: String) -> SightSettings? {
        let trimmed = code.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.hasPrefix("DH-SUB1:") {
            guard let data = Self.decodeBase64URL(String(trimmed.dropFirst(8))), let submission = try? JSONDecoder().decode(SightSubmission.self, from: data), submission.valid else { assignmentFeedback = "Student result code is invalid."; return nil }
            let target = submission.minimumAccuracy.map { submission.accuracy >= $0 ? "target met" : "target not met" } ?? "result received"
            importedTeacherReport = submission.report
            assignmentFeedback = "\(submission.title ?? "Student assignment") · \(submission.accuracy)% accuracy · \(submission.score) score · \(target) · \(submission.classification) · \(submission.level) \(submission.meter) \(submission.rhythm ?? "mixed") at \(submission.bpm) BPM.\(submission.report == nil ? "" : " Opt-in per-bar report included.")"
            message = assignmentFeedback; return nil
        }
        if trimmed.hasPrefix("DH-SA1:") {
            guard let data = Self.decodeBase64URL(String(trimmed.dropFirst(7))), let value = try? JSONDecoder().decode(SightAssignment.self, from: data), value.valid else { return nil }
            let normalized = value.settings.normalized
            stop(); assignment = value; assignmentFeedback = ""; importedTeacherReport = nil; exercise = value.exercise ?? SightExercise.generate(normalized, seed: value.seed); attempted = false; assisted = false
            originalExerciseForDrill = nil; result = nil; rated = []; phase = .setup; message = "\(value.title) loaded. Preview it before you start."; return normalized
        }
        let parts = trimmed.replacingOccurrences(of: "DH-SR1:", with: "").split(separator: ".", maxSplits: 1)
        guard parts.count == 2, let seed = UInt32(parts[0]) else { return nil }
        guard let data = Self.decodeBase64URL(String(parts[1])), let settings = try? JSONDecoder().decode(SightSettings.self, from: data) else { return nil }
        let normalized = settings.normalized
        stop(); assignment = nil; assignmentFeedback = ""; exercise = SightExercise.generate(normalized, seed: seed); attempted = false; assisted = false
        originalExerciseForDrill = nil; result = nil; rated = []; phase = .setup; message = "Shared assignment loaded. Preview it before you start."
        return normalized
    }
    private static func decodeBase64URL(_ payload: String) -> Data? {
        var value = payload.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        while value.count % 4 != 0 { value.append("=") }
        return Data(base64Encoded: value)
    }
    func submissionCode(includeTeacherReport: Bool = false) -> String? {
        guard let exercise, let result else { return nil }
        let value = SightSubmission(version: includeTeacherReport ? 2 : 1, title: assignment?.title, dueDate: assignment?.dueDate, minimumAccuracy: assignment?.minimumAccuracy, meter: exercise.settings.mixedMeters ? exercise.meters.joined(separator: " → ") : exercise.settings.meter, level: exercise.settings.level.rawValue, rhythm: exercise.settings.focusRhythm, bpm: exercise.settings.bpm, accuracy: result.accuracy, score: result.score, classification: classification, report: includeTeacherReport ? SightTeacherReport.make(exercise: exercise, rated: rated) : nil)
        guard let data = try? JSONEncoder().encode(value) else { return nil }
        return data.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }
    func stop() { generation += 1; task?.cancel(); task = nil; audio.stop(); speech.stopSpeaking(at: .immediate); referencing = false; midiCalibrating = false; midiCalibrationTargets = []; midiCalibrationOffsets = []; midiCalibrationNext = 0; liveHitMessage = "" }
    func cancel() { stop(); sessionQueue = []; sessionTotal = 0; sessionIndex = 0; sessionResults = []; phase = .setup; message = "Attempt ended. Restarting this exercise counts as practice." }
    func start(_ settings: SightSettings, source: String, sourceProfile: String? = nil, inputCalibrated: Bool? = nil, inputCalibrationSpreadMs: Int? = nil, inputCalibrationAgeDays: Int? = nil, inputTimingCorrectionMs: Int? = nil, previewSeconds: Int = 10, countInBars: Int = 1, countInSubdivision: String = "quarter", spokenCountIn: Bool = false, targetPlayback: Bool = false, liveFeedback: Bool = false, sourcePattern: PracticePattern? = nil, sourceTemplate: SightCustomTemplate? = nil) {
        stop()
        if exercise == nil || exercise?.settings != settings.normalized || sourcePattern != nil && exercise?.sourceLabel != sourcePattern?.name || sourceTemplate != nil && exercise?.sourceLabel != sourceTemplate?.name { fresh(settings, sourcePattern: sourcePattern, sourceTemplate: sourceTemplate) }
        guard let exercise else { return }
        let previewLength = [0, 5, 10].contains(previewSeconds) ? previewSeconds : 10
        let countBars = min(2, max(0, countInBars))
        SightHistory.remember(exercise.fingerprint)
        currentPreviewSeconds = previewLength; currentCountInBars = countBars; currentTargetPlayback = targetPlayback
        currentInputProfile = sourceProfile ?? source; currentInputCalibrated = inputCalibrated
        currentInputCalibrationSpreadMs = inputCalibrationSpreadMs; currentInputCalibrationAgeDays = inputCalibrationAgeDays; currentInputTimingCorrectionMs = inputTimingCorrectionMs
        reviewCursorBeat = nil
        practicePass = attempted; liveFeedbackEnabled = liveFeedback; liveHitMessage = ""
        classification = targetPlayback || assisted ? "assisted" : attempted ? "practice" : "reading"
        attempted = true; result = nil; confidenceRecorded = true; rated = []; performedHits = []; selectedSource = source
        phase = previewLength > 0 ? .preview : countBars > 0 ? .countIn : .playing; seconds = previewLength
        do { try audio.prepare() } catch { cancel(); message = "Drum audio unavailable. Check audio output and restart as practice."; return }
        let token = generation
        let previewEnd = ProcessInfo.processInfo.systemUptime + Double(previewLength)
        let beatDuration = 60 / Double(exercise.settings.bpm)
        let divisions = countInSubdivision == "sixteenth" ? 4 : countInSubdivision == "eighth" ? 2 : 1
        let countInDuration = Double(countBars) * exercise.beatsForBar(0) * beatDuration
        startAt = previewEnd + countInDuration
        endAt = startAt + exercise.duration
        expected = PracticeRules.expectedHits(pattern: exercise.pattern, bpm: exercise.settings.bpm, repetitions: 1, startAt: startAt, includeRudiments: exercise.settings.rudimentFocus != nil).map { original in
            var adjusted = original
            let steadyOffset = Double(original.step) * PracticeRules.stepDuration(secondsPerBeat: exercise.settings.bpm, subdivision: exercise.subdivision)
            adjusted.at = startAt + exercise.time(atStep: original.step) + (original.at - startAt - steadyOffset)
            return adjusted
        }
        task = Task { [weak self] in
            var lastClick = -1
            var nextTargetHit = 0
            while !Task.isCancelled {
                guard let self, self.generation == token else { return }
                let now = ProcessInfo.processInfo.systemUptime
                if now < previewEnd { self.seconds = max(0, Int(ceil(previewEnd - now))); self.phase = .preview }
                else if now < self.startAt { self.phase = .countIn }
                else if now < self.endAt + 0.11 { self.phase = .playing; self.beat = exercise.beat(atTime: now - self.startAt) }
                else { self.finish(exercise, source: source); return }
                if targetPlayback && now >= self.startAt && now < self.endAt + 0.11 {
                    while nextTargetHit < exercise.hits.count && self.startAt + exercise.time(atStep: exercise.hits[nextTargetHit].step) <= now {
                        self.audio.playTarget(exercise.hits[nextTargetHit].instrument, velocity: exercise.hits[nextTargetHit].velocityTarget ?? (exercise.hits[nextTargetHit].accent ? 110 : 75))
                        nextTargetHit += 1
                    }
                }
                if now >= previewEnd && now < self.endAt {
                    let countIn = now < self.startAt
                    let elapsed = countIn ? now - previewEnd : now - self.startAt
                    let elapsedBeats = countIn ? elapsed / beatDuration : exercise.beat(atTime: elapsed)
                    let bar: Int
                    let inBar: TimeInterval
                    let beatsInBar: Double
                    let meter: String
                    if countIn {
                        beatsInBar = exercise.beatsForBar(0); meter = exercise.meterForBar(0)
                        bar = Int(elapsedBeats / beatsInBar); inBar = elapsed.truncatingRemainder(dividingBy: beatsInBar * beatDuration)
                    } else {
                        bar = exercise.barIndex(forBeat: elapsedBeats); meter = exercise.meterForBar(bar); beatsInBar = exercise.beatsForBar(bar)
                        inBar = (elapsedBeats - exercise.startBeatForBar(bar)) * 60 / Double(exercise.bpm(forBar: bar))
                    }
                    let activeDivisions = countIn ? divisions : 1
                    let activeBeatDuration = countIn ? beatDuration : 60 / Double(exercise.bpm(forBar: bar))
                    let tickIndex = Int(inBar / activeBeatDuration * Double(activeDivisions))
                    let click = (countIn ? bar : countBars + bar) * 100 + tickIndex
                    if click != lastClick {
                        let beatPosition = Double(tickIndex) / Double(activeDivisions)
                        let accentBeats = SightSettings.groupStarts(meter)
                        let accent = accentBeats.contains { abs($0 - beatPosition) < 0.001 }
                        self.audio.playSightClick(sightClickVoice, accent: groupedClickAccents && accent)
                        self.hapticCueAccent = accent; self.hapticCueIndex += 1; lastClick = click
                        let syllables = activeDivisions == 4 ? ["", "e", "&", "a"] : activeDivisions == 2 ? ["", "&"] : [""]
                        if countIn { self.countInSyllable = "\(tickIndex / activeDivisions + 1)\(syllables[tickIndex % activeDivisions])" }
                        if countIn && spokenCountIn && tickIndex == 0 {
                            let words = meter == "7/8" ? "One, two, three, four" : Array(["One", "two", "three", "four", "five", "six", "seven"].prefix(Int(ceil(beatsInBar)))).joined(separator: ", ")
                            let utterance = AVSpeechUtterance(string: words); utterance.rate = min(0.55, max(0.3, Float(exercise.settings.bpm) / 160)); self.speech.speak(utterance)
                        }
                        if countIn { self.countInBar = bar + 1; self.countInBeat = tickIndex / activeDivisions + 1 }
                    }
                }
                try? await Task.sleep(for: .milliseconds(8))
            }
        }
    }
    func hit(_ voice: DrumVoice, source: String, at: Double = ProcessInfo.processInfo.systemUptime, midiArticulation: String? = nil, correctionMs: Double = 0, velocity: Int? = nil, sticking: String? = nil) {
        guard selectedSource == source, phase == .playing || phase == .countIn, at >= startAt - 0.1, at <= endAt + 0.1, rated.count < 10000 else { return }
        if source != "audio-voices" { audio.play(voice, velocity: velocity ?? 86) }
        let corrected = at - correctionMs / 1000
        performedHits.append(SightPerformedHit(instrument: voice, at: corrected - startAt, velocity: velocity, sticking: sticking))
        let requireSticking = exercise?.settings.rudimentFocus != nil && (source == "keyboard" || source == "touch")
        if let index = PracticeRules.closestUnmatchedIndex(at: corrected, in: expected, instrument: voice, midiArticulation: midiArticulation, respectArticulationTarget: false, sticking: sticking, respectStickingTarget: requireSticking), abs(expected[index].at - corrected) <= 0.1 {
            if let targetArticulation = expected[index].midiArticulationTarget, targetArticulation != midiArticulation {
                rated.append(RatedHit(instrument: voice, rating: .extra, step: expected[index].step, midiArticulation: midiArticulation, velocity: velocity, velocityTarget: expected[index].velocityTarget, handTarget: expected[index].stickingTarget, handPlayed: sticking, articulation: expected[index].articulation))
            } else {
                let offset = (corrected - expected[index].at) * 1000
                expected[index].matched = true
                rated.append(RatedHit(instrument: voice, rating: PracticeRules.classify(offsetMs: offset), offsetMs: Int(offset.rounded()), step: expected[index].step, midiArticulation: midiArticulation, midiArticulationTarget: expected[index].midiArticulationTarget, velocity: velocity, velocityTarget: expected[index].velocityTarget, handTarget: expected[index].stickingTarget, handPlayed: sticking, articulation: expected[index].articulation))
            }
        } else {
            let step = max(0, min((exercise?.totalSteps ?? 1) - 1, Int((exercise?.beat(atTime: corrected - startAt) ?? 0) * Double(exercise?.subdivision ?? 4) / 4)))
            rated.append(RatedHit(instrument: voice, rating: .extra, step: step, midiArticulation: midiArticulation, velocity: velocity))
        }
        if liveFeedbackEnabled && practicePass, let latest = rated.last {
            if latest.rating == .extra { liveHitMessage = "Extra \(voice.title)" }
            else if let offset = latest.offsetMs { liveHitMessage = "\(voice.title) · \(abs(offset)) ms \(offset == 0 ? "on time" : offset < 0 ? "early" : "late")" }
        }
    }
    func startMIDITimingCalibration(sourceID: String, bpm: Int) {
        guard !sourceID.isEmpty, !active else { message = "Connect the MIDI device and finish the current attempt first."; return }
        stop()
        do { try audio.prepare() } catch { message = "Could not prepare MIDI timing clicks."; return }
        let beatDuration = 60 / Double(max(40, min(200, bpm)))
        let first = ProcessInfo.processInfo.systemUptime + 2
        midiCalibrationTargets = (0..<8).map { first + Double($0) * beatDuration }
        midiCalibrationOffsets = []; midiCalibrationNext = 0; midiCalibrationSource = sourceID; midiCalibrating = true
        message = "Listen to four count-in clicks, then tap the mapped snare on the next eight clicks."
        let token = generation
        task = Task { [weak self] in
            for click in 0..<12 {
                let deadline = first - 4 * beatDuration + Double(click) * beatDuration
                let delay = deadline - ProcessInfo.processInfo.systemUptime
                if delay > 0 { try? await Task.sleep(for: .seconds(delay)) }
                guard !Task.isCancelled, let self, self.generation == token else { return }
                self.audio.playSightClick(sightClickVoice, accent: groupedClickAccents && click % 4 == 0)
            }
            let remaining = first + 8 * beatDuration + 0.7 - ProcessInfo.processInfo.systemUptime
            if remaining > 0 { try? await Task.sleep(for: .seconds(remaining)) }
            guard !Task.isCancelled, let self, self.generation == token else { return }
            self.finishMIDITimingCalibration(sourceID: sourceID)
        }
    }
    func recordMIDITimingHit(_ voice: DrumVoice, at: TimeInterval, sourceID: String) {
        guard midiCalibrating, sourceID == midiCalibrationSource else { return }
        guard voice == .snare else { message = "Use the mapped snare pad for each timing click."; return }
        while midiCalibrationNext < midiCalibrationTargets.count && at > midiCalibrationTargets[midiCalibrationNext] + 0.24 { midiCalibrationNext += 1 }
        guard midiCalibrationNext < midiCalibrationTargets.count else { return }
        let target = midiCalibrationTargets[midiCalibrationNext]
        guard abs(at - target) <= 0.24 else { return }
        midiCalibrationOffsets.append((at - target) * 1000); midiCalibrationNext += 1
        message = "Timing taps: \(midiCalibrationOffsets.count) of \(midiCalibrationTargets.count)."
        if midiCalibrationOffsets.count == midiCalibrationTargets.count { finishMIDITimingCalibration(sourceID: sourceID) }
    }
    private func finishMIDITimingCalibration(sourceID: String) {
        guard midiCalibrating else { return }
        let offsets = midiCalibrationOffsets
        stop()
        guard offsets.count >= 4 else { message = "Only \(offsets.count) usable taps. Try again with steady snare strokes."; return }
        let ordered = offsets.sorted()
        let median = ordered[ordered.count / 2]
        let spread = ordered.map { abs($0 - median) }.sorted()[ordered.count / 2]
        NativeMIDICalibration.save(median, spread: spread, calibrated: true, for: sourceID)
        message = "MIDI timing calibrated: \(Int(median.rounded())) ms correction with ±\(Int(spread.rounded())) ms tap variation."
    }
    private func finish(_ exercise: SightExercise, source: String) {
        for hit in expected where !hit.matched { rated.append(RatedHit(instrument: hit.instrument, rating: .miss, step: hit.step, midiArticulationTarget: hit.midiArticulationTarget, handTarget: hit.stickingTarget, articulation: hit.articulation)) }
        let result = PracticeRules.result(pattern: exercise.pattern, bpm: exercise.settings.bpm, playedAt: .now, ratedHits: rated)
        let offsets = rated.compactMap(\.offsetMs)
        if assisted { classification = "assisted" }
        let mean = offsets.isEmpty ? nil : Int((Double(offsets.reduce(0, +)) / Double(offsets.count)).rounded())
        let spread: Int?
        if let mean, !offsets.isEmpty { spread = Int((Double(offsets.reduce(0) { $0 + abs($1 - mean) }) / Double(offsets.count)).rounded()) }
        else { spread = nil }
        var row = SightAttempt(seed: exercise.seed, settings: exercise.settings, source: source, inputProfile: currentInputProfile, classification: classification, targetPlayback: currentTargetPlayback, score: result.score, accuracy: result.accuracy, dynamicAccuracy: SightAnalytics.dynamicAccuracy(exercise: exercise, rated: rated), rudimentAccuracy: SightAnalytics.rudimentAccuracy(exercise: exercise, rated: rated), contextErrors: SightAnalytics.contextErrors(exercise: exercise, rated: rated), meanOffsetMs: mean, misses: result.miss, extras: result.extra, fluency: SightFluency.calculate(exercise: exercise, rated: rated), voiceScores: SightAnalytics.voiceScores(exercise: exercise, rated: rated), sourceLabel: exercise.sourceLabel, previewSeconds: currentPreviewSeconds, countInBars: currentCountInBars, assignmentTitle: assignment?.title, assignmentDueDate: assignment?.dueDate, assignmentMinimumAccuracy: assignment?.minimumAccuracy, fingerprint: exercise.fingerprint, timingSpreadMs: spread, earlyHits: offsets.filter { $0 < 0 }.count, lateHits: offsets.filter { $0 > 0 }.count, pulseRecovery: SightAnalytics.pulseRecovery(exercise: exercise, rated: rated), inputCalibrated: currentInputCalibrated, inputCalibrationSpreadMs: currentInputCalibrationSpreadMs, inputCalibrationAgeDays: currentInputCalibrationAgeDays, inputTimingCorrectionMs: currentInputTimingCorrectionMs)
        row.version = exercise.version
        history = Array((history + [row]).suffix(100))
        confidenceAttemptID = row.id; confidenceRecorded = false
        if sessionTotal > 0 && row.classification == "reading" { sessionResults.append(row) }
        do { try SightHistory.write(history) } catch { message = "Result could not be saved." }
        stop(); self.result = result; phase = .results
    }
    func submitConfidence(_ value: Int?) {
        guard confidenceAttemptID != nil, let index = history.lastIndex(where: { $0.id == confidenceAttemptID }) else { confidenceRecorded = true; return }
        history[index].confidence = value
        do { try SightHistory.write(history) } catch { message = "Confidence note could not be saved; the score remains available." }
        confidenceRecorded = true
    }
    func startBarDrill(_ bar: Int) {
        guard let exercise else { return }
        let selectedBar = max(0, min(exercise.settings.bars - 1, bar))
        var drill = exercise.repeatingBar(selectedBar)
        drill.settings.bpm = max(40, exercise.settings.bpm - 10)
        originalExerciseForDrill = exercise; self.exercise = drill
        attempted = true; assisted = false; result = nil; rated = []; phase = .setup
        message = "Bar \(selectedBar + 1) repeats twice at \(drill.settings.bpm) BPM as practice. Return to the full phrase when you are ready."
    }
    func startRangeDrill(_ startBar: Int, _ endBar: Int, repeats: Int) {
        guard let exercise else { return }
        let start = min(exercise.settings.bars - 1, max(0, startBar)), end = min(exercise.settings.bars - 1, max(start, min(endBar, start + 80 / min(4, max(2, repeats)) - 1)))
        var drill = exercise.repeatingRange(start, end, repeats: repeats)
        drill.settings.bpm = max(40, exercise.settings.bpm - 5)
        originalExerciseForDrill = exercise; self.exercise = drill
        attempted = true; assisted = false; result = nil; rated = []; performedHits = []; phase = .setup
        message = "Bars \(start + 1)–\(end + 1) repeat \(min(4, max(2, repeats))) times at \(drill.settings.bpm) BPM as practice. Return to the full phrase when ready."
    }
    func startWeakestBarDrill() {
        guard let exercise else { return }
        var weakest = 0, mostErrors = -1
        for bar in 0..<exercise.settings.bars {
            let errors = rated.filter { hit in
                guard let step = hit.step else { return false }
                return exercise.barIndex(forBeat: Double(step) * 4 / Double(exercise.subdivision)) == bar && (hit.rating == .miss || hit.rating == .extra)
            }.count
            if errors > mostErrors { weakest = bar; mostErrors = errors }
        }
        startBarDrill(weakest)
    }
    func startErrorFocusDrill() {
        guard let exercise, let result, result.miss + result.extra > 0 else { return }
        let drill = SightAnalytics.errorDrill(exercise: exercise, rated: rated, seed: .random(in: .min ... .max), recent: recentFingerprints, history: history)
        transferCheckSettings = exercise.settings; transferCheck = false; originalExerciseForDrill = nil
        self.exercise = drill.exercise; attempted = true; assisted = false; self.result = nil; confidenceRecorded = true; rated = []; performedHits = []; phase = .setup
        message = "Focused \(drill.focus) practice for \(drill.voice) at a gentler tempo. This is practice; an unseen transfer phrase follows it."
    }
    func startTransferCheck() {
        guard let settings = transferCheckSettings else { return }
        exercise = SightExercise.generateFresh(settings, seed: .random(in: .min ... .max), recentFingerprints: recentFingerprints)
        transferCheckSettings = nil; transferCheck = true; originalExerciseForDrill = nil
        attempted = true; assisted = false; result = nil; confidenceRecorded = true; rated = []; performedHits = []; phase = .setup
        message = "Unseen transfer phrase ready. This check remains practice and does not change first-read trends."
    }
    func returnToFullPhrase() {
        guard let originalExerciseForDrill else { return }
        exercise = originalExerciseForDrill; self.originalExerciseForDrill = nil
        attempted = true; result = nil; rated = []; phase = .setup; message = "Full phrase restored. The next pass counts as practice."
    }
    func speakNotes(_ exercise: SightExercise) {
        assisted = true; classification = "assisted"
        let description = exercise.accessibleDescription
        speech.stopSpeaking(at: .immediate)
        speech.speak(AVSpeechUtterance(string: description))
    }
    func reference() {
        playReview(mode: "reference")
    }
    func playReview(mode: String, speed: Double = 1, barIndex: Int? = nil, highlightStep: Int? = nil) {
        guard let exercise, phase == .results else { return }
        stop(); referencing = true
        let segmentStart = barIndex.map { exercise.time(atBeat: exercise.startBeatForBar($0)) } ?? 0
        let segmentDuration = barIndex.map { exercise.time(atBeat: exercise.startBeatForBar($0) + exercise.beatsForBar($0)) - segmentStart } ?? exercise.duration
        if let highlightStep { reviewCursorBeat = Double(highlightStep) * 4 / Double(exercise.subdivision) }
        else if let barIndex { reviewCursorBeat = exercise.startBeatForBar(barIndex) }
        do { try audio.prepare() } catch { referencing = false; message = "Reference audio unavailable."; return }
        let token = generation
        task = Task { [weak self] in
            let sources: [String] = mode == "compare" ? ["reference", "learner"] : [mode]
            for source in sources {
                let base = ProcessInfo.processInfo.systemUptime + 0.1
                let events: [(TimeInterval, DrumVoice, Int?)]
                if source == "reference" {
                    events = exercise.hits.compactMap { hit in
                        if let barIndex, exercise.barIndex(forBeat: Double(hit.step) * 4 / Double(exercise.subdivision)) != barIndex { return nil }
                        return (exercise.time(atStep: hit.step) - segmentStart, hit.instrument, hit.velocityTarget ?? (hit.accent ? 110 : 75))
                    }
                } else {
                    events = (self?.performedHits ?? []).compactMap { hit in
                        if barIndex != nil && (hit.at < segmentStart || hit.at >= segmentStart + segmentDuration) { return nil }
                        return (hit.at - segmentStart, hit.instrument, hit.velocity)
                    }
                }
                for event in events.sorted(by: { $0.0 < $1.0 }) {
                    let deadline = base + event.0 / max(0.5, min(1.5, speed))
                    let delay = deadline - ProcessInfo.processInfo.systemUptime
                    if delay > 0 { try? await Task.sleep(for: .seconds(delay)) }
                    guard !Task.isCancelled, let self, self.generation == token else { return }
                    if source == "reference" { self.audio.playTarget(event.1, velocity: event.2 ?? 75) } else { self.audio.play(event.1, velocity: event.2 ?? 86) }
                }
                let duration = segmentDuration / max(0.5, min(1.5, speed))
                let remaining = base + duration + 0.25 - ProcessInfo.processInfo.systemUptime
                if remaining > 0 { try? await Task.sleep(for: .seconds(remaining)) }
                if source == "reference" && mode == "compare" { try? await Task.sleep(for: .milliseconds(500)) }
            }
            guard !Task.isCancelled else { return }; self?.stop()
        }
    }
    func recommendation(for settings: SightSettings, source: String) -> (settings: SightSettings, reason: String)? {
        let pastReads = history.filter { $0.classification == "reading" && $0.source == source }
        let grouped = Dictionary(grouping: pastReads) { "\($0.settings.level.rawValue)|\($0.settings.bpm)|\($0.settings.meter)|\($0.settings.focusRhythm)|\($0.source)" }
        let due = grouped.values.compactMap { rows -> (SightSettings, Int, Date, Int)? in
            let ordered = rows.sorted { $0.playedAt < $1.playedAt }
            guard let last = ordered.last else { return nil }
            let recent = ordered.suffix(3), average = recent.reduce(0) { $0 + $1.accuracy } / max(1, recent.count)
            var interval = average < 55 ? 1 : average < 70 ? 2 : average < 80 ? 4 : average < 90 ? 7 : 10
            let strongStreak = ordered.suffix(3).reversed().prefix(while: { $0.accuracy >= 90 }).count
            if strongStreak >= 2 { interval = min(30, interval * (strongStreak >= 3 ? 3 : 2)) }
            let mismatch = (last.confidence ?? 3) * 20 - last.accuracy
            if mismatch >= 20 { interval = max(1, interval / 2) }
            guard Date().timeIntervalSince(last.playedAt) >= Double(interval) * 24 * 60 * 60 else { return nil }
            return (last.settings, average, last.playedAt, interval)
        }.sorted { $0.1 != $1.1 ? $0.1 < $1.1 : $0.2 < $1.2 }.first
        if let due {
            var review = due.0; review.bars = 2; review.style = "varied"; review.density = "light"
            return (review.normalized, "Spaced review: \(due.0.level.rawValue) \(due.0.meter) \(due.0.focusRhythm) at \(due.0.bpm) BPM is due after \(due.3) days on \(source); recent accuracy was \(due.1)%.")
        }
        let rows = history.filter { $0.classification == "reading" && $0.source == source && $0.settings.level == settings.level && $0.settings.bpm == settings.bpm && $0.settings.bars == settings.bars && $0.settings.meter == settings.meter && $0.settings.triplets == settings.triplets && $0.settings.snareOnly == settings.snareOnly && $0.settings.focusVoice == settings.focusVoice && $0.settings.focusRhythm == settings.focusRhythm && $0.settings.style == settings.style }
        guard rows.count >= 3 else { return nil }
        let average = rows.suffix(3).reduce(0) { $0 + $1.accuracy } / 3
        var next = settings
        if average >= 88 && settings.bpm < 200 { next.bpm = min(200, settings.bpm + 5) }
        else if average >= 88 && settings.level == .beginner && settings.focusRhythm != "eighths" { next.focusRhythm = "eighths" }
        else if average >= 88 && settings.level == .beginner { next.level = .intermediate }
        else if average >= 88 && settings.level == .intermediate { next.level = .advanced }
        else if average >= 88 && settings.level == .advanced && SightSettings.denominator(settings.meter) == 4 && settings.focusRhythm != "septuplets" {
            let rhythmOrder = ["quarters", "eighths", "sixteenths", "triplets", "quintuplets", "septuplets"]
            if settings.focusRhythm == "mixed" { next.focusRhythm = "triplets" }
            else if let index = rhythmOrder.firstIndex(of: settings.focusRhythm), index + 1 < rhythmOrder.count { next.focusRhythm = rhythmOrder[index + 1] }
            else { return nil }
        }
        else if average < 65 {
            if settings.focusRhythm == "mixed" { next.focusRhythm = settings.level == .beginner ? "quarters" : "eighths" }
            else if ["sixteenths", "triplets", "quintuplets", "septuplets"].contains(settings.focusRhythm) { next.focusRhythm = "eighths" }
            else if settings.focusRhythm == "eighths" { next.focusRhythm = "quarters" }
            else if settings.bpm > 40 { next.bpm = max(40, settings.bpm - 5) }
            else { return nil }
        }
        else { return nil }
        return (next.normalized, "Based on your last three first readings, which averaged \(average)% at this setting.")
    }
}

struct SightReadingView: View {
    let content: MobileContentDocument
    @StateObject private var controller = SightReadingController()
    @StateObject private var midi = MobileMIDIInput()
    @StateObject private var microphone = MobileMicrophoneInput()
    @State private var settings = SightSettings()
    @State private var lengthPreset: Int? = 30
    @State private var source = "touch"
    @State private var microphoneCalibrationVoice: DrumVoice = .snare
    @State private var zoom = 1.0
    @State private var tempoLadder = false
    @State private var previewSeconds = 10
    @State private var countInBars = 1
    @State private var countInSubdivision = "quarter"
    @State private var spokenCountIn = false
    @State private var playTargetDrums = true
    @State private var liveFeedback = false
    @State private var adaptiveMode = false
    @State private var cueLevel = "full"
    @State private var exerciseOrigin = "generated"
    @State private var repertoirePatternID = ""
    @State private var customTemplates = SightHistory.readTemplates()
    @State private var selectedTemplateID = ""
    @State private var templateName = "My reading phrase"
    @State private var templateBars = 1
    @State private var templateStatus = ""
    @State private var templateMixedGrid = false
    @State private var templateBeatGrid: [Int] = []
    @State private var templateDraft: [PatternHit] = []
    @State private var templateAccent = false
    @State private var dynamicIntent = "normal"
    @AppStorage("drumHero.sightReading.haptics") private var hapticCues = false
    @State private var includeTeacherReport = false
    @State private var showSticking = false
    @State private var selectedRudimentHand = "R"
    @State private var hideCursorDuringPlay = false
    @State private var scoreReveal = "full"
    @AppStorage("drumHero.sightAudio.clickVoice") private var clickVoiceRaw = "hihat"
    @AppStorage("drumHero.sightAudio.groupedAccents") private var groupedClickAccents = true
    @State private var rangeStart = 0
    @State private var rangeEnd = 0
    @State private var rangeRepeats = 2
    @State private var focusMode = false
    @State private var goal = SightHistory.readGoal()
    @State private var goalDraft = SightGoal()
    @State private var goalStatus = ""
    @State private var historyLevel = "Any"
    @State private var historyMeter = "Any"
    @State private var historyInput = "Any"
    @State private var historyTempo = "Any"
    @State private var assignmentCode = ""
    @State private var assignmentTitle = "Reading assignment"
    @State private var assignmentDueDate = ""
    @State private var assignmentMinimumAccuracy = 80
    @State private var shareAssignmentCode = ""
    @State private var phrasePackName = "My phrase pack"
    @State private var phrasePackCode = ""
    @State private var phrasePackInput = ""
    @State private var printableURL: URL?
    @State private var midiExportURL: URL?
    @State private var musicXmlExportURL: URL?
    @State private var selectedMidiSourceID = ""
    @State private var sessionLength = 5
    @State private var reviewSpeed = 1.0
    @State private var midiReadinessRemaining: [DrumVoice] = []
    @State private var midiReadinessVerified: [DrumVoice] = []
    @State private var velocityCalibrationVoice: DrumVoice = .snare
    @State private var velocityCalibrationStage: String?
    @State private var velocityCalibrationSamples: [Int] = []
    @State private var velocityCalibrationSoftMedian: Int?
    @State private var velocityCalibrationStatus = ""
    @FocusState private var keyboardFocused: Bool
    @Environment(\.scenePhase) private var scenePhase
    @AppStorage("drumHero.nativeInputOffset.touch") private var touchCorrection = 0.0
    @AppStorage("drumHero.sightAudio.learner") private var sightLearnerLevel = 0.9
    @AppStorage("drumHero.sightAudio.target") private var sightTargetLevel = 0.55
    @AppStorage("drumHero.sightAudio.click") private var sightClickLevel = 0.65
    private var clickVoice: DrumVoice {
        get { DrumVoice(rawValue: clickVoiceRaw) ?? .hihat }
        set { clickVoiceRaw = newValue.rawValue }
    }
    private var midiCorrection: Double { NativeMIDICalibration.correction(for: selectedMidiSourceID) }
    private var repertoirePatterns: [PracticePattern] {
        content.songPatterns.filter { pattern in
            pattern.meter.map { meter in ["12/8", "9/8", "7/8", "6/8", "5/4", "4/4", "3/4", "2/4"].contains { meter.hasPrefix($0) } } == true
                && [4, 8, 12, 16].contains(pattern.subdivision)
                && !(pattern.meter.map { $0.split(separator: "/").last == "8" } == true && pattern.subdivision % 8 != 0)
                && !pattern.hits.isEmpty
        }
    }
    private var selectedSourcePattern: PracticePattern? { repertoirePatterns.first { $0.id == repertoirePatternID } }
    private var selectedCustomTemplate: SightCustomTemplate? { customTemplates.first { $0.id == selectedTemplateID } }
    private var effectiveCueLevel: String {
        guard cueLevel == "adaptive" else { return cueLevel }
        let samples = controller.history.filter { $0.classification == "reading" && $0.settings.level == settings.level && $0.settings.meter == settings.meter && $0.source == source }.suffix(3)
        guard samples.count == 3 else { return "full" }
        let average = samples.reduce(0) { $0 + $1.accuracy } / samples.count
        return average >= 90 ? "standard" : average >= 80 ? "compact" : "full"
    }
    private var midiCalibrationAgeDays: Int? {
        guard let date = NativeMIDICalibration.calibrationDate(for: selectedMidiSourceID) else { return nil }
        return max(0, Int(Date().timeIntervalSince(date) / 86400))
    }
    private var midiCalibrationSummary: String {
        guard NativeMIDICalibration.wasCalibrated(for: selectedMidiSourceID) else { return "not calibrated" }
        let age = midiCalibrationAgeDays.map { "\($0) days ago" } ?? "previously"
        let spread = NativeMIDICalibration.spread(for: selectedMidiSourceID).map { " · ±\(Int($0.rounded())) ms tap variation" } ?? ""
        return "calibrated \(age) · \(Int(midiCorrection)) ms correction\(spread)\(midiCalibrationAgeDays.map { $0 > 30 ? " · recalibration recommended" : "" } ?? "")"
    }
    @MainActor private func medianVelocity(_ values: [Int]) -> Int {
        let sorted = values.sorted()
        return sorted[sorted.count / 2]
    }
    @MainActor private func saveCurrentTemplate() {
        guard let exercise = controller.exercise,
              let template = SightCustomTemplate.from(exercise: exercise, name: templateName, bars: templateBars) else {
            templateStatus = "Choose a phrase with notes in the selected measures and one consistent meter."
            return
        }
        customTemplates = Array((customTemplates + [template]).suffix(40))
        do {
            try SightHistory.writeTemplates(customTemplates)
            selectedTemplateID = template.id
            exerciseOrigin = "template"
            settings.level = template.level; settings.meter = template.meter; settings.mixedMeters = false
            settings = settings.normalized
            controller.fresh(settings, sourceTemplate: template)
            templateStatus = "Saved \(template.bars ?? 1) measures as \(template.name). It can now be reused as a reading phrase."
        } catch { templateStatus = "Could not save this phrase template." }
    }
    private var authoredBeatCount: Int { Int(SightSettings.beatsPerBar(settings.meter).rounded()) * templateBars }
    private func authoredGrid(_ beat: Int) -> Int { templateBeatGrid.indices.contains(beat) ? templateBeatGrid[beat] : 16 }
    private func setAuthoredGrid(_ grid: Int, at beat: Int) {
        var rows = templateBeatGrid
        if rows.count < authoredBeatCount { rows += Array(repeating: 16, count: authoredBeatCount - rows.count) }
        guard rows.indices.contains(beat), [8, 12, 16].contains(grid) else { return }
        rows[beat] = grid; templateBeatGrid = rows
        let allowed = Set((0..<authoredBeatCount).flatMap { index in let value = rows[index]; return (0..<(value / 4)).map { index * 12 + $0 * (12 / (value / 4)) } })
        templateDraft.removeAll { !allowed.contains($0.step) }
    }
    private func toggleAuthoredNote(beat: Int, slot: Int, voice: DrumVoice) {
        let grid = authoredGrid(beat), step = beat * 12 + slot * (12 / (grid / 4))
        if let index = templateDraft.firstIndex(where: { $0.step == step && $0.instrument == voice }) { templateDraft.remove(at: index) }
        else {
            guard templateDraft.filter({ $0.step == step }).count < 3 else { templateStatus = "A grid position can contain at most three simultaneous drum hits."; return }
            templateDraft.append(PatternHit(step: step, instrument: voice, accent: templateAccent))
        }
    }
    @MainActor private func saveAuthoredTemplate() {
        guard settings.level == .advanced, SightSettings.denominator(settings.meter) == 4, !templateDraft.isEmpty else {
            templateStatus = "Choose Advanced level, a quarter-note meter, and add at least one note."; return
        }
        let grids = Array((0..<authoredBeatCount).map(authoredGrid))
        let template = SightCustomTemplate(id: UUID().uuidString.lowercased(), name: String(templateName.trimmingCharacters(in: .whitespacesAndNewlines).prefix(80)), level: .advanced,
            meter: settings.meter, subdivision: 48, beats: SightSettings.beatsPerBar(settings.meter), bars: templateBars, beatSubdivisions: grids,
            hits: templateDraft.sorted { $0.step < $1.step }, createdAt: ISO8601DateFormatter().string(from: .now))
        guard template.valid else { templateStatus = "This custom phrase has an unsupported note position."; return }
        customTemplates = Array((customTemplates + [template]).suffix(40))
        do {
            try SightHistory.writeTemplates(customTemplates)
            selectedTemplateID = template.id; exerciseOrigin = "template"
            settings.level = .advanced; settings.meter = template.meter; settings.mixedMeters = false; settings.mixedSubdivisions = true; settings.focusRhythm = "mixed"; settings.style = "varied"
            settings = settings.normalized; controller.fresh(settings, sourceTemplate: template)
            templateStatus = "Saved your per-beat subdivision phrase as \(template.name)."
        } catch { templateStatus = "Could not save this phrase template." }
    }
    @MainActor private func createPhrasePackCode() {
        let selected = Array(customTemplates.suffix(20))
        let pack = SightPhrasePack(name: String(phrasePackName.trimmingCharacters(in: .whitespacesAndNewlines).prefix(80)), templates: selected)
        guard pack.valid, let data = try? JSONEncoder().encode(pack), data.count <= 30_000 else { templateStatus = "Save up to 20 phrases and name the pack first."; return }
        phrasePackCode = "DH-SP1:" + data.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
        templateStatus = "Phrase pack code ready to share."
    }
    @MainActor private func importPhrasePackCode() {
        guard phrasePackInput.count <= 40_000, phrasePackInput.hasPrefix("DH-SP1:") else { templateStatus = "Paste a supported DH-SP1 phrase pack code."; return }
        let encoded = String(phrasePackInput.dropFirst("DH-SP1:".count)).replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        let padded = encoded + String(repeating: "=", count: (4 - encoded.count % 4) % 4)
        guard let data = Data(base64Encoded: padded), let pack = try? JSONDecoder().decode(SightPhrasePack.self, from: data), pack.valid else { templateStatus = "That phrase pack code is invalid."; return }
        let timestamp = ISO8601DateFormatter().string(from: .now)
        let imported = pack.templates.map { item -> SightCustomTemplate in var copy = item; copy.id = UUID().uuidString.lowercased(); copy.createdAt = timestamp; return copy }
        do {
            customTemplates = Array((customTemplates + imported).suffix(40))
            try SightHistory.writeTemplates(customTemplates)
            selectedTemplateID = imported.first?.id ?? selectedTemplateID; exerciseOrigin = "template"; phrasePackInput = ""
            templateStatus = "Imported \(imported.count) phrases from \(pack.name)."
        } catch { templateStatus = "Could not save the imported phrases." }
    }
    @MainActor private func receiveSightMIDIHit(_ voice: DrumVoice, at: TimeInterval, velocity: Int, sourceID: String, articulation: String?) {
        if let stage = velocityCalibrationStage, sourceID == selectedMidiSourceID {
            guard voice == velocityCalibrationVoice else { velocityCalibrationStatus = "Strike only the selected \(velocityCalibrationVoice.title) pad during this calibration."; return }
            velocityCalibrationSamples.append(velocity)
            guard velocityCalibrationSamples.count >= 5 else {
                velocityCalibrationStatus = "\(stage == "soft" ? "Soft" : "Accented") strikes · \(velocityCalibrationSamples.count)/5"
                return
            }
            let measured = medianVelocity(velocityCalibrationSamples)
            velocityCalibrationSamples = []
            if stage == "soft" {
                velocityCalibrationSoftMedian = measured
                velocityCalibrationStage = "accent"
                velocityCalibrationStatus = "Soft level saved. Strike five comfortable accented hits on \(velocityCalibrationVoice.title)."
            } else if let soft = velocityCalibrationSoftMedian,
                      NativeMIDIVelocityCalibration.save(soft, accent: measured, for: sourceID, voice: velocityCalibrationVoice) {
                velocityCalibrationStage = nil; velocityCalibrationSoftMedian = nil
                velocityCalibrationStatus = "\(velocityCalibrationVoice.title) dynamics calibrated for this MIDI device."
            } else {
                velocityCalibrationStage = "soft"; velocityCalibrationSoftMedian = nil
                velocityCalibrationStatus = "The accent level must be clearly stronger than the soft level. Repeat the calibration."
            }
            return
        }
        if let expected = midiReadinessRemaining.first {
            if voice == expected {
                midiReadinessVerified.append(voice); midiReadinessRemaining.removeFirst()
                controller.message = midiReadinessRemaining.first.map { "\(voice.title) confirmed. Now strike \($0.title)." } ?? "All mapped drum voices responded. MIDI is ready for this device."
            } else { controller.message = "Detected \(voice.title); strike the requested \(expected.title) pad next." }
            return
        }
        if controller.midiCalibrating { controller.recordMIDITimingHit(voice, at: at, sourceID: sourceID); return }
        let scoredVelocity = settings.dynamicsFocus ? NativeMIDIVelocityCalibration.normalized(velocity, for: sourceID, voice: voice) : velocity
        controller.hit(voice, source: "midi", at: at, midiArticulation: articulation, correctionMs: NativeMIDICalibration.correction(for: sourceID), velocity: scoredVelocity)
    }
    @MainActor private func startSelectedExercise() {
        if settings.dynamicsFocus && source == "midi" {
            guard midi.connectedSources.contains(selectedMidiSourceID) else { controller.message = "Connect MIDI before reading dynamics."; return }
            let missing = DrumVoice.allCases.filter { NativeMIDIVelocityCalibration.range(for: selectedMidiSourceID, voice: $0) == nil }
            guard missing.isEmpty else { controller.message = "Calibrate soft and accented MIDI strikes for: \(missing.map(\.title).joined(separator: ", "))."; return }
        }
        if let articulation = settings.articulationFocus {
            guard source == "midi" else { controller.message = "Choose MIDI input to score articulation, or clear the articulation focus."; return }
            guard (midi.articulationNotes[articulation] ?? -1) >= 0 else { controller.message = "Map a MIDI note to \(articulation.replacingOccurrences(of: "-", with: " ")) before starting."; return }
        }
        let correction = source == "midi" ? Int(midiCorrection.rounded()) : source == "touch" || source == "audio-voices" ? Int(NativeMIDICalibration.correction(for: source == "audio-voices" ? "microphone" : "touch").rounded()) : 0
        let inputID = source == "audio-voices" ? "microphone" : selectedMidiSourceID
        let calibrated = source == "midi" ? NativeMIDICalibration.wasCalibrated(for: inputID) : source == "audio-voices" ? NativeMIDICalibration.microphoneWasCalibrated : source == "touch" ? NativeMIDICalibration.touchWasCalibrated : false
        let spread = source == "midi" || source == "audio-voices" ? NativeMIDICalibration.spread(for: inputID).map { Int($0.rounded()) } : nil
        let age = NativeMIDICalibration.calibrationDate(for: inputID).map { max(0, Int(Date().timeIntervalSince($0) / 86400)) }
        let run = {
            controller.configureAudio(learner: sightLearnerLevel, target: sightTargetLevel, click: sightClickLevel)
            controller.configureClick(voice: clickVoice, groupedAccents: groupedClickAccents)
            controller.start(settings, source: source, sourceProfile: source == "midi" ? "midi:\(selectedMidiSourceID)" : source == "audio-voices" ? "microphone-kit-classifier" : source, inputCalibrated: calibrated, inputCalibrationSpreadMs: spread, inputCalibrationAgeDays: age, inputTimingCorrectionMs: correction, previewSeconds: previewSeconds, countInBars: countInBars, countInSubdivision: countInSubdivision, spokenCountIn: spokenCountIn, targetPlayback: playTargetDrums, liveFeedback: liveFeedback, sourcePattern: exerciseOrigin == "repertoire" ? selectedSourcePattern : nil, sourceTemplate: exerciseOrigin == "template" ? selectedCustomTemplate : nil)
            keyboardFocused = true
        }
        guard source == "audio-voices" else { microphone.stop(); run(); return }
        guard microphone.canClassifyKit else { controller.message = "Calibrate all five drum voices before using microphone recognition."; return }
        microphone.stop()
        Task { @MainActor in
            do {
                try await microphone.start(voice: .snare, classifyVoices: true) { voice, at in
                    controller.hit(voice, source: "audio-voices", at: at, correctionMs: NativeMIDICalibration.correction(for: "microphone"))
                }
                run()
            } catch { controller.message = microphone.status }
        }
    }
    @MainActor private func startMicrophoneCalibration() {
        guard !controller.active else { controller.message = "Finish or cancel the current attempt before calibrating the microphone."; return }
        microphone.stop()
        Task { @MainActor in
            do { try await microphone.start(voice: microphoneCalibrationVoice, classifyVoices: false) { _, _ in } }
            catch { controller.message = microphone.status }
        }
    }
    @MainActor private func cancelSightAttempt() { controller.cancel(); microphone.stop() }
    @ViewBuilder private var liveFeedbackDisplay: some View {
        if liveFeedback && !controller.liveHitMessage.isEmpty {
            Text(controller.liveHitMessage).font(.headline).frame(maxWidth: .infinity).accessibilityAddTraits(.updatesFrequently)
        }
    }

    private func loopMeasureRangeSection(for exercise: SightExercise) -> some View {
        let barOptions = Array(0..<exercise.settings.bars)
        let safeStart = min(max(0, rangeStart), max(0, exercise.settings.bars - 1))
        let endUpperBound = min(exercise.settings.bars, safeStart + max(1, 80 / rangeRepeats))
        let endOptions = Array(safeStart..<endUpperBound)
        return GroupBox("Loop a measure range as practice") {
            VStack(alignment: .leading) {
                Picker("Start bar", selection: $rangeStart) {
                    ForEach(barOptions, id: \.self) { bar in Text("Bar \(bar + 1)").tag(bar) }
                }
                .onChange(of: rangeStart) { _, value in
                    rangeEnd = min(max(value, rangeEnd), value + 80 / rangeRepeats - 1)
                }
                Picker("End bar", selection: $rangeEnd) {
                    ForEach(endOptions, id: \.self) { bar in Text("Bar \(bar + 1)").tag(bar) }
                }
                Stepper("Repeats: \(rangeRepeats)", value: $rangeRepeats, in: 2...4)
                    .onChange(of: rangeRepeats) { _, value in
                        rangeEnd = min(max(rangeStart, rangeEnd), rangeStart + 80 / value - 1)
                    }
                Button("Practice bars \(rangeStart + 1)–\(max(rangeStart, rangeEnd) + 1), \(rangeRepeats) repeats") {
                    controller.startRangeDrill(rangeStart, max(rangeStart, rangeEnd), repeats: rangeRepeats)
                    settings = controller.exercise?.settings ?? settings
                    lengthPreset = nil
                }
            }
        }
    }

    private func errorSummary(exercise: SightExercise, bar: Int, voice: DrumVoice) -> String {
        var misses = 0
        var extras = 0
        for hit in controller.rated {
            guard hit.instrument == voice, let step = hit.step else { continue }
            let beat = Double(step) * 4.0 / Double(exercise.subdivision)
            guard exercise.barIndex(forBeat: beat) == bar else { continue }
            if hit.rating == .miss { misses += 1 }
            if hit.rating == .extra { extras += 1 }
        }
        return "\(voice.title): \(misses) misses, \(extras) extras"
    }

    private func ratedHits(in exercise: SightExercise, bar: Int) -> [RatedHit] {
        controller.rated.filter { hit in
            guard let step = hit.step else { return false }
            return exercise.barIndex(forBeat: Double(step) * 4.0 / Double(exercise.subdivision)) == bar
        }.sorted { ($0.step ?? 0) < ($1.step ?? 0) }
    }

    private func confidenceSummary(_ confidence: Int, accuracy: Int) -> String {
        let confidencePercent = confidence * 20
        let difference = confidencePercent - accuracy
        let comparison = difference >= 0
            ? "\(difference) points more confident than the score"
            : "\(-difference) points less confident than the score"
        return "Confidence: \(confidence)/5 (\(confidencePercent)%) · \(comparison)."
    }

    private func inputCalibrationSummary(for attempt: SightAttempt) -> String {
        let calibration = attempt.inputCalibrated == true
            ? "calibrated \(attempt.inputCalibrationAgeDays.map { "\($0) days ago" } ?? "previously")"
            : "not calibrated"
        let correction = attempt.inputTimingCorrectionMs.map { " · \($0) ms correction" } ?? ""
        let spread = attempt.inputCalibrationSpreadMs.map { " · ±\($0) ms tap variation" } ?? ""
        let recommendation = (attempt.inputCalibrationAgeDays ?? 0) > 30 ? " · recalibration recommended" : ""
        return "Input check: \(calibration)\(correction)\(spread)\(recommendation)."
    }

    private func timingConsistencySummary(for attempt: SightAttempt) -> String? {
        guard let spread = attempt.timingSpreadMs else { return nil }
        let early = attempt.earlyHits ?? 0
        let late = attempt.lateHits ?? 0
        return "Timing consistency: \(spread) ms average spread · \(early) early · \(late) late"
    }

    private func contextErrorSummary(_ errors: [SightContextError]) -> String {
        let items = errors.map { error in
            let context = error.context.replacingOccurrences(of: "-", with: " ")
            return "\(context) · \(error.count)"
        }
        return "Where the reading broke down · " + items.joined(separator: " · ")
    }

    private func adaptiveStepSummary(next: SightSettings?, previewSeconds: Int?) -> String {
        let settingsSummary: String
        if let next {
            settingsSummary = "Try \(next.focusRhythm) rhythms at \(next.density) density and \(next.bpm) BPM"
        } else {
            settingsSummary = "Keep the current rhythm and tempo"
        }
        let previewSummary = previewSeconds.map { " with a \($0)-second preview" } ?? ""
        return settingsSummary + previewSummary + "."
    }

    private func assignmentSummary(_ assignment: SightAssignment, accuracy: Int) -> String {
        let target = accuracy >= (assignment.minimumAccuracy ?? 0) ? "Assignment target met" : "Assignment target not met"
        let requirement = assignment.minimumAccuracy.map { " · \($0)% required" } ?? ""
        let dueDate = assignment.dueDate.map { " · due \($0)" } ?? ""
        return "\(target) · \(assignment.title)\(requirement)\(dueDate)"
    }

    private func sightTouchPad(_ voice: DrumVoice, index: Int) -> some View {
        let label: String
        if effectiveCueLevel == "standard" { label = "Pad \(index + 1)" }
        else { label = voice.title }
        return Button(label) {
            controller.hit(voice, source: source, correctionMs: touchCorrection, velocity: settings.dynamicsFocus ? manualDynamicVelocity : nil, sticking: settings.rudimentFocus != nil && voice == .snare ? selectedRudimentHand : nil)
        }
        .accessibilityLabel("\(voice.title) drum pad")
        .frame(minWidth: 44, minHeight: 60)
        .disabled(controller.phase != .playing || source == "midi" || source == "audio-voices")
    }
    private var manualDynamicVelocity: Int { dynamicIntent == "ghost" ? 45 : dynamicIntent == "accent" ? 105 : 70 }

    private func noteReviewRow(_ note: RatedHit, exercise: SightExercise, bar: Int) -> some View {
        let step = note.step ?? 0
        let localStep = step - exercise.startStepForBar(bar)
        let beat = Double(localStep) * 4.0 / Double(exercise.subdivision) + 1.0
        let timing = note.offsetMs.map { offset in
            " · \(abs(offset)) ms \(offset < 0 ? "early" : offset > 0 ? "late" : "on time")"
        } ?? ""
        let title = "\(note.rating.rawValue.capitalized) · \(note.instrument.title) · beat \(beat.formatted(.number.precision(.fractionLength(0...2))))\(timing)"
        let needsPractice = note.rating == .miss || note.rating == .extra || abs(note.offsetMs ?? 0) > 50
        return VStack(alignment: .leading, spacing: 6) {
            Text(title)
            if needsPractice {
                Button("Replay bar \(bar + 1) with this note highlighted") {
                    controller.playReview(mode: "compare", speed: reviewSpeed, barIndex: bar, highlightStep: step)
                }
                .disabled(controller.referencing)
                Button("Practice this bar twice at \(max(40, exercise.settings.bpm - 10)) BPM") {
                    controller.startBarDrill(bar)
                    settings = controller.exercise?.settings ?? settings
                    lengthPreset = nil
                }
            }
        }
    }

    private func barReviewSection(exercise: SightExercise, bar: Int) -> some View {
        DisclosureGroup {
            VStack(alignment: .leading, spacing: 8) {
                ForEach(DrumVoice.allCases) { voice in
                    Text(errorSummary(exercise: exercise, bar: bar, voice: voice))
                }
                ForEach(Array(ratedHits(in: exercise, bar: bar).enumerated()), id: \.offset) { item in
                    noteReviewRow(item.element, exercise: exercise, bar: bar)
                }
            }
        } label: {
            Text("Bar \(bar + 1) — misses and extras")
        }
    }

    private func articulationSummary(exercise: SightExercise, articulation: String) -> String? {
        let targets = exercise.hits.filter { $0.midiArticulationTarget == articulation }
        guard !targets.isEmpty else { return nil }
        let correct = targets.reduce(into: 0) { count, target in
            let matched = controller.rated.contains { row in
                row.step == target.step && row.instrument == target.instrument &&
                    row.midiArticulationTarget == articulation &&
                    (row.rating == .great || row.rating == .good)
            }
            if matched { count += 1 }
        }
        let accuracy = correct * 100 / targets.count
        let name = articulation.replacingOccurrences(of: "-", with: " ")
        return "Articulation · \(correct)/\(targets.count) \(name) · \(accuracy)%"
    }

    private func advanceTempoLadder() {
        var next = settings
        next.bpm = min(200, next.bpm + 5)
        settings = next.normalized
        controller.fresh(settings)
    }

    @ViewBuilder private var tempoLadderSection: some View {
        if tempoLadder, let result = controller.result {
            VStack(alignment: .leading, spacing: 8) {
                Text("Tempo ladder advances by five BPM after an 85% pass.").font(.caption)
                if result.accuracy >= 85 && settings.bpm < 200 {
                    let nextBPM = settings.bpm + 5
                    let nextTempoLabel = "Next tempo: \(nextBPM) BPM"
                    Button(nextTempoLabel, action: advanceTempoLadder)
                } else if result.accuracy >= 85 {
                    Text("Tempo ladder complete at 200 BPM.")
                } else {
                    Text("Retry this phrase and reach 85% to advance.").font(.caption)
                }
            }
        }
    }

    private func sessionProgressSummary(completed: Int, total: Int, average: Int?, complete: Bool) -> String {
        let result: String
        if complete { result = average.map { "\($0)% average accuracy" } ?? "no first-read results" }
        else { result = average.map { "\($0)% average accuracy so far" } ?? "this pass did not count as a first read" }
        if complete { return "Set complete · \(completed) first reads · \(result)" }
        return "\(completed) of \(total) first reads complete · \(result)"
    }

    @ViewBuilder private var sessionProgressSection: some View {
        if controller.sessionTotal > 0 {
            let stages = ["Warm-up", "Build", "Review", "Goal", "Stretch"]
            let stageIndex = controller.sessionIndex - 1
            let stage: String? = controller.sessionLabel == "Goal study path" && stages.indices.contains(stageIndex) ? stages[stageIndex] : nil
            let average: Int? = controller.sessionResults.isEmpty
                ? nil
                : controller.sessionResults.reduce(0) { partial, item in partial + item.accuracy } / controller.sessionResults.count
            let complete = controller.sessionQueueIsEmpty
            let title = "\(controller.sessionLabel) · exercise \(controller.sessionIndex) of \(controller.sessionTotal)"
            GroupBox(title) {
                VStack(alignment: .leading, spacing: 8) {
                    if let stage { Text("Study stage: \(stage).") }
                    Text(sessionProgressSummary(completed: controller.sessionResults.count, total: controller.sessionTotal,
                                                 average: average, complete: complete))
                    if !complete {
                        Button("Next exercise in set") {
                            controller.nextSessionExercise()
                            settings = controller.exercise?.settings ?? settings
                        }
                    }
                }
            }
        }
    }

    @ViewBuilder private var resultSubmissionLink: some View {
        if let code = controller.submissionCode(includeTeacherReport: includeTeacherReport) {
            let item = "DH-SUB1:\(code)"
            ShareLink(item: item) {
                Label("Send result to teacher", systemImage: "square.and.arrow.up")
            }
        }
    }

    @ViewBuilder private var confidenceReflectionPanel: some View {
        if controller.result != nil && !controller.confidenceRecorded {
            GroupBox("Before seeing your score") {
                VStack(alignment: .leading, spacing: 10) {
                    Text("How confident did you feel while reading this phrase?")
                    HStack {
                        ForEach(1...5, id: \.self) { value in
                            Button("\(value)") { controller.submitConfidence(value) }
                                .accessibilityLabel("Confidence \(value) out of 5")
                        }
                    }
                    Text("1 = not sure · 5 = certain").font(.caption)
                    Button("Skip reflection") { controller.submitConfidence(nil) }
                    Text("This is saved with the attempt but does not affect the score or reading trends.").font(.caption)
                }
            }
        }
    }

    private func resultSummarySection(_ result: PracticeResult) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Sight-reading results").font(.title2).accessibilityAddTraits(.isHeader)
            Text("\(controller.classification) · \(result.accuracy)% accuracy · \(result.score) score")
            Text("\(result.miss) misses · \(result.extra) extras")
            if let row = controller.history.last {
                if let dynamicAccuracy = row.dynamicAccuracy {
                    Text("Dynamic reading accuracy · \(dynamicAccuracy)% · MIDI uses device calibration; touch and keyboard score the selected manual cue.")
                }
                if let rudimentAccuracy = row.rudimentAccuracy { Text("Rudiment stroke accuracy · \(rudimentAccuracy)%") }
                if let contextErrors = row.contextErrors, !contextErrors.isEmpty {
                    Text(contextErrorSummary(contextErrors)).font(.caption)
                }
            }
            if let exercise = controller.exercise,
               let articulation = exercise.settings.articulationFocus,
               let summary = articulationSummary(exercise: exercise, articulation: articulation) {
                Text(summary)
            }
            if let assignment = controller.assignment {
                Text(assignmentSummary(assignment, accuracy: result.accuracy))
                    .accessibilityIdentifier("sight-assignment-result")
            }
            if let fluency = controller.history.last?.fluency, !fluency.isEmpty {
                let text = fluency.keys.sorted().map { key in "\(key): \(fluency[key] ?? 0)%" }.joined(separator: " · ")
                Text("Reading fluency · " + text).font(.caption)
            }
            let offsets = controller.rated.compactMap(\.offsetMs)
            if !offsets.isEmpty {
                let totalOffset = offsets.reduce(0) { partial, value in partial + value }
                let meanOffset = totalOffset / max(1, offsets.count)
                Text("Average timing: \(meanOffset) ms (negative = early, positive = late)")
            }
            if let row = controller.history.last {
                if let summary = timingConsistencySummary(for: row) { Text(summary) }
                if let recovery = row.pulseRecovery {
                    Text("Pulse recovery after errors: \(recovery)% of the next two beats stayed in time.")
                }
                if let confidence = row.confidence {
                    Text(confidenceSummary(confidence, accuracy: result.accuracy))
                }
                if row.source == "midi" || row.source == "audio-voices" {
                    Text(inputCalibrationSummary(for: row))
                }
            }
        }
    }

    private func resultPracticeSection(_ result: PracticeResult) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            if adaptiveMode, controller.classification == "reading", let exercise = controller.exercise {
                let next = SightSettings.adaptiveNext(from: exercise.settings, accuracy: result.accuracy,
                                                       timingSpreadMs: controller.history.last?.timingSpreadMs)
                let nextPreview = SightSettings.adaptivePreviewSeconds(current: previewSeconds,
                                                                        accuracy: result.accuracy,
                                                                        timingSpreadMs: controller.history.last?.timingSpreadMs)
                GroupBox("Adaptive next step") {
                    if next != nil || nextPreview != nil {
                        Text(adaptiveStepSummary(next: next, previewSeconds: nextPreview))
                        Button("Continue with adaptive exercise") {
                            let updatedSettings = next ?? exercise.settings
                            settings = updatedSettings
                            previewSeconds = nextPreview ?? previewSeconds
                            controller.fresh(updatedSettings)
                        }
                    } else {
                        Text("Hold this setting steady; your accuracy and timing are in the practice range.")
                    }
                }
            }
            if let exercise = controller.exercise {
                loopMeasureRangeSection(for: exercise)
                ForEach(0..<exercise.settings.bars, id: \.self) { bar in
                    barReviewSection(exercise: exercise, bar: bar)
                }
            }
            tempoLadderSection
            if controller.originalExerciseForDrill == nil {
                Button("Practice weakest bar twice") {
                    controller.startWeakestBarDrill()
                    settings = controller.exercise?.settings ?? settings
                    lengthPreset = nil
                }
            }
            if result.miss + result.extra > 0 && !controller.transferCheck {
                Button("Practice the main error pattern") {
                    controller.startErrorFocusDrill()
                    settings = controller.exercise?.settings ?? settings
                    lengthPreset = nil
                }
            }
            if controller.transferCheckSettings != nil && !controller.transferCheck {
                Button("Check transfer on a new phrase") {
                    controller.startTransferCheck()
                    settings = controller.exercise?.settings ?? settings
                }
            }
            sessionProgressSection
            resultSubmissionLink
            Picker("Review speed", selection: $reviewSpeed) {
                Text("0.5×").tag(0.5)
                Text("0.75×").tag(0.75)
                Text("1×").tag(1.0)
                Text("1.25×").tag(1.25)
            }
            Button(controller.referencing ? "Stop playback" : "Play reference") {
                if controller.referencing { controller.stop() }
                else { controller.playReview(mode: "reference", speed: reviewSpeed) }
            }
            Button("Play my pass") { controller.playReview(mode: "learner", speed: reviewSpeed) }
                .disabled(controller.referencing)
            Button("Compare reference and my pass") { controller.playReview(mode: "compare", speed: reviewSpeed) }
                .disabled(controller.referencing)
        }
    }

    @ViewBuilder private var teacherAssignmentPanel: some View {
        if !focusMode, !controller.active {
            GroupBox("Teacher assignment") {
                VStack(alignment: .leading, spacing: 8) {
                    TextField("Assignment title", text: $assignmentTitle).textFieldStyle(.roundedBorder)
                    TextField("Due date (YYYY-MM-DD, optional)", text: $assignmentDueDate).textFieldStyle(.roundedBorder)
                    Stepper("Minimum accuracy: \(assignmentMinimumAccuracy)%", value: $assignmentMinimumAccuracy, in: 50...100)
                    Button("Create seeded assignment", action: createTeacherAssignment)
                    if !shareAssignmentCode.isEmpty {
                        ShareLink(item: "DH-SA1:\(shareAssignmentCode)") {
                            Label("Share assignment code", systemImage: "square.and.arrow.up")
                        }
                    }
                    if let exercise = controller.exercise {
                        Button("Prepare MIDI file") { midiExportURL = makeMIDIFile(exercise) }
                        if let midiExportURL {
                            ShareLink(item: midiExportURL) { Label("Share MIDI (.mid)", systemImage: "square.and.arrow.up") }
                        }
                        Button("Prepare MusicXML score") { musicXmlExportURL = makeMusicXMLFile(exercise) }
                        if let musicXmlExportURL {
                            ShareLink(item: musicXmlExportURL) { Label("Share MusicXML", systemImage: "square.and.arrow.up") }
                        }
                        Button("Prepare printable score") {
                            printableURL = makePrintablePDF(exercise, showSticking: showSticking)
                        }
                        if let printableURL {
                            ShareLink(item: printableURL) {
                                Label("Print or share PDF", systemImage: "printer")
                            }
                        }
                    }
                    Text("Assignments carry a fixed seed, due date, and accuracy target. Students can send a result code back for review.")
                        .font(.caption)
                }
            }
        }
    }

    @ViewBuilder private var assignmentImportPanel: some View {
        if !focusMode {
            DisclosureGroup("Import a student assignment") {
                TextField("Assignment code", text: $assignmentCode)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                Button("Load shared assignment", action: loadStudentAssignment)
                if !controller.assignmentFeedback.isEmpty {
                    Text(controller.assignmentFeedback).accessibilityIdentifier("sight-assignment-feedback")
                }
                if let report = controller.importedTeacherReport {
                    GroupBox("Opt-in per-bar report") {
                        ForEach(Array(report.enumerated()), id: \.offset) { item in
                            let row = item.element
                            Text("Bar \(row.bar) · \(row.voice): \(row.expected) expected, \(row.misses) missed, \(row.extras) extra · \(row.early) early, \(row.late) late · mean \(row.meanOffsetMs.map { "\($0) ms" } ?? "—")")
                                .font(.caption)
                        }
                    }
                }
            }
        }
    }

    @ViewBuilder private var recommendationPanel: some View {
        if !focusMode, !controller.active,
           let recommendation = controller.recommendation(for: settings, source: source) {
            GroupBox("Suggested next step") {
                VStack(alignment: .leading, spacing: 8) {
                    Text(recommendation.reason)
                    Button(suggestionLabel(recommendation.settings)) {
                        settings = recommendation.settings
                        controller.fresh(recommendation.settings)
                    }
                }
            }
        }
    }

    private func createTeacherAssignment() {
        if let code = controller.createAssignmentCode(settings: settings, title: assignmentTitle,
                                                     dueDate: assignmentDueDate,
                                                     minimumAccuracy: assignmentMinimumAccuracy,
                                                     sourcePattern: exerciseOrigin == "repertoire" ? selectedSourcePattern : nil,
                                                     sourceTemplate: exerciseOrigin == "template" ? selectedCustomTemplate : nil) {
            shareAssignmentCode = code
        } else {
            shareAssignmentCode = ""
        }
    }

    private func loadStudentAssignment() {
        if let loaded = controller.loadAssignment(assignmentCode) {
            settings = loaded
            lengthPreset = nil
            printableURL = nil
            shareAssignmentCode = ""
        } else if controller.assignmentFeedback.isEmpty {
            controller.message = "Assignment code is invalid."
        }
    }

    private func activeExerciseSummary() -> String {
        let meterLabel: String
        if settings.mixedMeters {
            meterLabel = controller.exercise?.meters.joined(separator: " → ") ?? "Mixed meter"
        } else {
            meterLabel = settings.meter
        }
        let parts = [
            settings.level.rawValue,
            settings.tempoShape == "steady" ? "\(settings.bpm) BPM" : "\(settings.bpm)→\(controller.exercise?.bpm(forBar: settings.bars - 1) ?? settings.bpm) BPM",
            meterLabel,
            "\(settings.bars) bars",
            settings.style,
            settings.mixedSubdivisions ? "mixed eighth, triplet, and sixteenth grids" : settings.focusRhythm,
            settings.focusVoice
        ]
        return parts.joined(separator: " · ")
    }

    private func beginNewExercise() {
        controller.fresh(settings,
                         sourcePattern: exerciseOrigin == "repertoire" ? selectedSourcePattern : nil,
                         sourceTemplate: exerciseOrigin == "template" ? selectedCustomTemplate : nil)
    }

    private func beginExerciseSet() {
        controller.startSession(settings, count: sessionLength)
    }

    @ViewBuilder private var phaseControls: some View {
        if controller.active {
            VStack(alignment: .leading, spacing: 8) {
                Text(activeExerciseSummary()).font(.caption)
                if let sourceLabel = controller.exercise?.sourceLabel {
                    Text("Repertoire excerpt · \(sourceLabel)")
                        .font(.caption).foregroundStyle(.secondary)
                }
                HStack {
                    Button(controller.midiCalibrating ? "Cancel MIDI timing check" : "Cancel attempt") {
                        cancelSightAttempt()
                    }
                    Button(focusMode ? "Exit performance view" : "Performance view") {
                        focusMode.toggle()
                    }
                }
            }
        } else if !focusMode {
            setup.disabled(controller.referencing)
            HStack {
                Button(controller.phase == .results ? "Retry as practice" : "Start sight reading") {
                    if source == "midi" && midi.connectedSources.isEmpty {
                        controller.message = "Connect MIDI first."
                        return
                    }
                    startSelectedExercise()
                }
                .disabled(controller.referencing)
                Button("New exercise", action: beginNewExercise).disabled(controller.referencing)
                if !focusMode {
                    let title = "Start \(sessionLength)-exercise set"
                    Button(title, action: beginExerciseSet).disabled(controller.referencing)
                }
            }
        }
    }

    private func scoreNotationPanel(_ exercise: SightExercise, availableWidth: CGFloat) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack { Text("Notation zoom"); Slider(value: $zoom, in: 0.75...2) }
            let denseSubdivision = exercise.subdivision == 48
            let measuresPerLine = denseSubdivision ? 1 : availableWidth >= 700 ? 4 : 2
            let widthPerMeasure = max(denseSubdivision ? CGFloat(680) : CGFloat(190), (availableWidth - 32) / CGFloat(measuresPerLine))
            let measureWidth = widthPerMeasure * CGFloat(zoom)
            let measureHeight = CGFloat(170) * CGFloat(zoom)
            let activeBeat: Double? = controller.phase == .playing ? controller.beat : controller.reviewCursorBeat
            let cursorAnnouncement = activeBeat.map { accessibleCursorDescription(exercise, beat: $0) } ?? ""
            Text(cursorAnnouncement)
                .font(.caption2).frame(height: 1).opacity(0.01)
                .accessibilityElement().accessibilityLabel(cursorAnnouncement).accessibilityAddTraits(.updatesFrequently)
                .onChange(of: cursorAnnouncement) { _, value in
                    guard controller.phase == .playing, !value.isEmpty else { return }
                    UIAccessibility.post(notification: .announcement, argument: value)
                }
            let systemCount = (exercise.settings.bars + measuresPerLine - 1) / measuresPerLine
            ScrollViewReader { horizontalScroll in
                ScrollView(.horizontal) {
                    VStack(alignment: .leading, spacing: 10) {
                        ForEach(0..<systemCount, id: \.self) { system in
                            let firstBar = system * measuresPerLine
                            let lastBar = min(exercise.settings.bars, firstBar + measuresPerLine)
                            SightStaffSystem(
                                exercise: exercise,
                                bars: Array(firstBar..<lastBar),
                                beat: activeBeat,
                                measureWidth: measureWidth,
                                measureHeight: measureHeight,
                                rated: controller.phase == .results && controller.confidenceRecorded ? controller.rated : [],
                                showSticking: showSticking,
                                showCursor: !hideCursorDuringPlay || controller.phase != .playing,
                                revealWindow: controller.phase == .playing ? scoreReveal : "full"
                            )
                        }
                    }
                }
                .onChange(of: exercise.barIndex(forBeat: controller.beat)) { _, bar in
                    guard controller.phase == .playing else { return }
                    let barID = "sight-bar-\(bar)"
                    horizontalScroll.scrollTo(barID, anchor: .center)
                }
            }
            scoreLegend(for: exercise)
            ForEach(Array(Set(exercise.meters)).sorted(), id: \.self) { meter in Text("\(meter) groups as \(SightSettings.grouping(meter)) · quarter-note BPM") }
            DisclosureGroup("Accessible counted notation") {
                Text(exercise.accessibleDescription)
                Button("Speak notes (assisted attempt)") { controller.speakNotes(exercise) }
            }
        }
    }

    private func accessibleCursorDescription(_ exercise: SightExercise, beat: Double) -> String {
        let bar = exercise.barIndex(forBeat: beat)
        let meter = exercise.meterForBar(bar)
        let local = max(0, beat - exercise.startBeatForBar(bar))
        let pulseUnit = SightSettings.denominator(meter) == 8 ? 0.5 : 1.0
        let pulse = Int(floor(local / pulseUnit)) + 1
        return "Measure \(bar + 1) of \(exercise.settings.bars), \(meter), \(SightSettings.denominator(meter) == 8 ? "eighth-note pulse" : "beat") \(pulse)."
    }

    @ViewBuilder private func scoreLegend(for exercise: SightExercise) -> some View {
        if effectiveCueLevel == "full" {
            let dynamicsCue = exercise.settings.dynamicsFocus
                ? " Parentheses mark ghost strokes; use MIDI velocity or the manual ghost/normal/accent selector."
                : " Accents are cues, not scored dynamics."
            Text("Legend: Kick · Space, Snare · F, Hi-hat · J, Tom · K, Crash · L. Cross heads: cymbals. > accent; rests: silence." + dynamicsCue)
                .font(.caption)
        } else if effectiveCueLevel == "compact" {
            let dynamicsCue = exercise.settings.dynamicsFocus ? " Parentheses mark ghost strokes." : ""
            Text("Voice is encoded by staff position. > marks an accent; rests are silence." + dynamicsCue)
                .font(.caption)
        }
    }

    @ViewBuilder private var completedResults: some View {
        if controller.confidenceRecorded, let result = controller.result {
            resultSummarySection(result)
            resultPracticeSection(result)
        }
    }

    private var readingHeaderContent: AnyView {
        AnyView(VStack(alignment: .leading, spacing: 10) {
            Toggle("Performance view", isOn: $focusMode)
            if !focusMode {
                Text("Read a fresh phrase, prepare silently for \(previewSeconds) seconds, use a \(countInBars)-bar count-in, then play once.")
            }
            phaseControls
            Text(status).accessibilityIdentifier("sight-status")
            if !focusMode { learningPathPanel }
            if !focusMode, !controller.active, let parent = controller.originalExerciseForDrill {
                Button("Return to full phrase") {
                    controller.returnToFullPhrase()
                    settings = parent.settings
                    lengthPreset = nil
                }
            }
        })
    }

    private var assignmentContent: AnyView {
        AnyView(VStack(alignment: .leading, spacing: 12) {
            teacherAssignmentPanel
            assignmentImportPanel
            recommendationPanel
        })
    }

    private func scoreContent(availableWidth: CGFloat) -> AnyView {
        if let exercise = controller.exercise, controller.phase != .setup {
            return AnyView(scoreNotationPanel(exercise, availableWidth: availableWidth))
        }
        return AnyView(EmptyView())
    }

    private var attemptContent: AnyView {
        AnyView(VStack(alignment: .leading, spacing: 12) {
            if settings.dynamicsFocus && (source == "touch" || source == "keyboard") {
                Picker("Dynamic cue · keys 1, 2, 3", selection: $dynamicIntent) {
                    Text("1 · Ghost").tag("ghost"); Text("2 · Normal").tag("normal"); Text("3 · Accent").tag("accent")
                }.pickerStyle(.segmented)
            }
            if settings.rudimentFocus != nil && source == "touch" {
                Picker("Rudiment hand", selection: $selectedRudimentHand) { Text("Right · R").tag("R"); Text("Left · L").tag("L") }.pickerStyle(.segmented)
            }
            HStack {
                ForEach(DrumVoice.allCases.indices, id: \.self) { index in
                    sightTouchPad(DrumVoice.allCases[index], index: index)
                }
            }
            liveFeedbackDisplay
            if controller.result != nil && controller.confidenceRecorded {
                Toggle("Include an opt-in per-bar teacher summary (misses, extras, early/late counts, mean timing; no raw notes)", isOn: $includeTeacherReport)
            }
            confidenceReflectionPanel
            completedResults
        })
    }

    private var progressContent: AnyView {
        if !focusMode {
            return AnyView(VStack(alignment: .leading, spacing: 12) {
                goalPanel
                history
            })
        }
        return AnyView(EmptyView())
    }

    private func sightPageContent(availableWidth: CGFloat) -> AnyView {
        AnyView(
            VStack(alignment: .leading, spacing: 18) {
                readingHeaderContent
                assignmentContent
                scoreContent(availableWidth: availableWidth)
                attemptContent
                progressContent
            }
            .padding()
        )
    }

    private func prepareSightReading() async {
        controller.configureAudio(learner: sightLearnerLevel, target: sightTargetLevel, click: sightClickLevel)
        controller.configureClick(voice: clickVoice, groupedAccents: groupedClickAccents)
        if repertoirePatternID.isEmpty { repertoirePatternID = repertoirePatterns.first?.id ?? "" }
        if selectedTemplateID.isEmpty { selectedTemplateID = customTemplates.first?.id ?? "" }
        while !Task.isCancelled {
            if source == "midi" && controller.active && !midi.hasLiveSources {
                cancelSightAttempt()
                controller.message = "MIDI disconnected. Restart as practice after reconnecting."
            }
            if source == "audio-voices" && controller.active && !microphone.isListening {
                cancelSightAttempt()
                controller.message = "Microphone input stopped. Restart after reconnecting the input."
            }
            try? await Task.sleep(for: .milliseconds(300))
        }
    }

    private func sightReadingScreenContent(availableWidth: CGFloat) -> AnyView {
        let scroll = AnyView(ScrollView { sightPageContent(availableWidth: availableWidth) })
        let navigation = AnyView(
            scroll
                .navigationTitle("Sight reading")
                .toolbar(focusMode ? .hidden : .visible, for: .navigationBar)
                .focusable().focused($keyboardFocused)
                .onKeyPress(phases: .down, action: handleKeyboardPress)
                .onChange(of: controller.hapticCueIndex) { _, _ in
                    if hapticCues { UIImpactFeedbackGenerator(style: controller.hapticCueAccent ? .medium : .light).impactOccurred(intensity: controller.hapticCueAccent ? 0.7 : 0.4) }
                }
                .task { await prepareSightReading() }
        )
        let sessionEvents = AnyView(
            navigation
                .onChange(of: scenePhase) { _, phase in handleScenePhaseChange(phase) }
                .onChange(of: selectedMidiSourceID) { _, _ in handleSelectedMIDISourceChange() }
                .onReceive(NotificationCenter.default.publisher(for: AVAudioSession.interruptionNotification), perform: handleAudioInterruption)
                .onReceive(NotificationCenter.default.publisher(for: AVAudioSession.routeChangeNotification), perform: handleAudioRouteChange)
                .onDisappear(perform: cleanupSightReading)
        )
        let exerciseEvents = AnyView(
            sessionEvents
                .onChange(of: source) { _, value in handleInputSourceChange(value) }
                .onChange(of: settings) { _, value in handleSightSettingsChange(value) }
                .onChange(of: controller.exercise?.settings.bars) { _, bars in handleSightBarsChange(bars) }
                .onChange(of: exerciseOrigin) { _, value in handleExerciseOriginChange(value) }
                .onChange(of: repertoirePatternID) { _, _ in handleRepertoirePatternChange() }
                .onChange(of: selectedTemplateID) { _, _ in handleTemplateSelectionChange() }
        )
        return AnyView(
            exerciseEvents
                .onChange(of: sightLearnerLevel) { _, _ in configureSightAudio() }
                .onChange(of: sightTargetLevel) { _, _ in configureSightAudio() }
                .onChange(of: sightClickLevel) { _, _ in configureSightAudio() }
                .onChange(of: clickVoice) { _, _ in configureSightClick() }
                .onChange(of: groupedClickAccents) { _, _ in configureSightClick() }
                .onChange(of: settings.bpm) { _, _ in updateBarsForTargetLength() }
                .onChange(of: settings.meter) { _, _ in updateBarsForTargetLength() }
        )
    }

    var body: some View {
        GeometryReader { geometry in
            sightReadingScreenContent(availableWidth: geometry.size.width)
        }
    }
    private var status: String {
        switch controller.phase {
        case .setup: controller.message
        case .preview: "Silent preview · \(controller.seconds) seconds"
        case .countIn: "Count-in · bar \(controller.countInBar) · \(controller.countInSyllable)"
        case .playing: "Play the notation"
        case .results: controller.message == "Ready" ? "Complete" : controller.message
        }
    }
    private var estimatedPerformanceLength: String {
        let meterChoices = settings.mixedMeters ? settings.meters : [settings.meter]
        let endBPM = settings.tempoShape == "accelerando" ? min(200, settings.bpm + 20) : settings.tempoShape == "ritardando" ? max(40, settings.bpm - 20) : settings.bpm
        let seconds = (0..<settings.bars).reduce(0.0) { total, bar in
            let progress = settings.bars <= 1 ? 0.0 : Double(bar) / Double(settings.bars - 1)
            let bpm = Int((Double(settings.bpm) + Double(endBPM - settings.bpm) * progress).rounded())
            let beats = SightSettings.beatsPerBar(meterChoices[bar % meterChoices.count])
            return total + beats * 60 / Double(bpm)
        }
        return "about \(Int(seconds.rounded())) seconds"
    }
    private func updateBarsForTargetLength() {
        guard let lengthPreset else { return }
        let bars = settings.normalized.bars(forDuration: lengthPreset)
        if settings.bars != bars { settings.bars = bars }
    }
    private func handleSightSettingsChange(_ value: SightSettings) {
        guard !controller.active else { return }
        let normalized = value.normalized
        settings = normalized
        if normalized.level != .advanced || SightSettings.denominator(normalized.meter) != 4 { templateMixedGrid = false; templateDraft = [] }
        guard controller.exercise?.settings != normalized else { return }
        let pattern = exerciseOrigin == "repertoire" ? selectedSourcePattern : nil
        let template = exerciseOrigin == "template" ? selectedCustomTemplate : nil
        controller.fresh(normalized, sourcePattern: pattern, sourceTemplate: template)
    }
    private func handleExerciseOriginChange(_ value: String) {
        switch value {
        case "repertoire":
            var sourceSettings = settings
            sourceSettings.articulationFocus = nil
            sourceSettings.mixedSubdivisions = false
            sourceSettings = sourceSettings.normalized
            settings = sourceSettings
            if let pattern = selectedSourcePattern {
                controller.fresh(sourceSettings, sourcePattern: pattern)
                settings = controller.exercise?.settings ?? sourceSettings
            }
        case "generated":
            controller.fresh(settings)
        case "template":
            guard let template = selectedCustomTemplate else { return }
            settings.level = template.level
            settings.meter = template.meter
            settings.mixedMeters = false
            settings.mixedSubdivisions = template.subdivision == 48
            settings.focusRhythm = template.subdivision == 20 ? "quintuplets" : template.subdivision == 28 ? "septuplets" : template.subdivision == 48 ? "mixed" : template.subdivision == 12 ? "triplets" : template.subdivision == 16 ? "sixteenths" : template.subdivision == 4 ? "quarters" : "eighths"
            settings.triplets = template.subdivision == 12
            settings = settings.normalized
            controller.fresh(settings, sourceTemplate: template)
        default:
            break
        }
    }
    private func handleSelectedMIDISourceChange() {
        midi.stop()
        if controller.midiCalibrating { cancelSightAttempt() }
    }
    private func handleAudioInterruption(_ notice: Notification) {
        guard let type = notice.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt else { return }
        if type == AVAudioSession.InterruptionType.began.rawValue, controller.active || controller.referencing {
            cancelSightAttempt()
        }
    }
    private func handleAudioRouteChange(_ notice: Notification) {
        guard let reason = notice.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt else { return }
        if reason == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue, controller.active || controller.referencing {
            cancelSightAttempt()
        }
    }
    private func handleRepertoirePatternChange() {
        guard exerciseOrigin == "repertoire", let pattern = selectedSourcePattern else { return }
        controller.fresh(settings, sourcePattern: pattern)
        settings = controller.exercise?.settings ?? settings
    }
    private func handleTemplateSelectionChange() {
        guard exerciseOrigin == "template", let template = selectedCustomTemplate else { return }
        settings.level = template.level
        settings.meter = template.meter
        settings.mixedMeters = false
        settings.mixedSubdivisions = template.subdivision == 48
        settings.focusRhythm = template.subdivision == 20 ? "quintuplets" : template.subdivision == 28 ? "septuplets" : template.subdivision == 48 ? "mixed" : template.subdivision == 12 ? "triplets" : template.subdivision == 16 ? "sixteenths" : template.subdivision == 4 ? "quarters" : "eighths"
        settings.triplets = template.subdivision == 12
        settings = settings.normalized
        controller.fresh(settings, sourceTemplate: template)
    }
    private func configureSightAudio() {
        controller.configureAudio(learner: sightLearnerLevel, target: sightTargetLevel, click: sightClickLevel)
    }
    private func configureSightClick() {
        controller.configureClick(voice: clickVoice, groupedAccents: groupedClickAccents)
    }
    private func handleSightBarsChange(_ bars: Int?) {
        guard let bars else { return }
        rangeStart = min(rangeStart, max(0, bars - 1))
        rangeEnd = min(max(rangeStart, rangeEnd), max(0, bars - 1))
    }
    private func handleScenePhaseChange(_ phase: ScenePhase) {
        if phase != .active && (controller.active || controller.referencing) { cancelSightAttempt() }
    }
    private func handleInputSourceChange(_ value: String) {
        if value != "audio-voices" && !controller.active { microphone.stop() }
    }
    private var setup: some View {
        GroupBox("Exercise setup") {
            VStack(alignment: .leading) {
                Picker("Exercise source", selection: $exerciseOrigin) { Text("Generated phrase").tag("generated"); if !repertoirePatterns.isEmpty { Text("Song library excerpt").tag("repertoire") }; if !customTemplates.isEmpty { Text("Saved custom template").tag("template") } }
                if exerciseOrigin == "repertoire" {
                    if repertoirePatterns.isEmpty { Text("No supported song parts are available in this library.").font(.caption) }
                    else {
                        Picker("Repertoire excerpt", selection: $repertoirePatternID) { ForEach(repertoirePatterns) { Text($0.name).tag($0.id) } }
                        Text("A seeded, contiguous excerpt is cut from the selected song part. Its original notation remains unscored until you play it.").font(.caption)
                    }
                }
                if exerciseOrigin == "template" {
                    if customTemplates.isEmpty { Text("Save a measure from a generated phrase to make a reusable template.").font(.caption) }
                    else {
                        Picker("Saved phrase", selection: $selectedTemplateID) { ForEach(customTemplates) { Text("\($0.name) · \($0.bars ?? 1) measures · \($0.meter)").tag($0.id) } }
                        Text("Saved one-, two-, or four-measure phrases repeat across the selected exercise length.").font(.caption)
                    }
                }
                GroupBox("Custom phrase templates") {
                    TextField("Template name", text: $templateName).textFieldStyle(.roundedBorder)
                    Picker("Measures to save", selection: $templateBars) { Text("1 measure").tag(1); Text("2 measures").tag(2); Text("4 measures").tag(4) }
                    if settings.level == .advanced && SightSettings.denominator(settings.meter) == 4 {
                        Toggle("Compose a phrase with a separate subdivision on each beat", isOn: Binding(get: { templateMixedGrid }, set: { enabled in
                            templateMixedGrid = enabled; templateDraft = []
                            let initial = settings.focusRhythm == "triplets" ? 12 : settings.focusRhythm == "eighths" ? 8 : 16
                            templateBeatGrid = Array(repeating: initial, count: authoredBeatCount)
                        }))
                    }
                    if templateMixedGrid {
                        Text("Choose eighths, triplets, or sixteenths on each beat, then tap the voice cells to add notes. The phrase uses quarter-note BPM.").font(.caption)
                        Toggle("Mark new notes as accented", isOn: $templateAccent)
                        ForEach(0..<authoredBeatCount, id: \.self) { beatIndex in
                            GroupBox("Measure \(beatIndex / Int(SightSettings.beatsPerBar(settings.meter).rounded()) + 1) · Beat \(beatIndex % Int(SightSettings.beatsPerBar(settings.meter).rounded()) + 1)") {
                                Picker("Subdivision", selection: Binding(get: { authoredGrid(beatIndex) }, set: { setAuthoredGrid($0, at: beatIndex) })) {
                                    Text("Eighths").tag(8); Text("Triplets").tag(12); Text("Sixteenths").tag(16)
                                }.pickerStyle(.segmented)
                                ForEach(DrumVoice.allCases) { voice in
                                    HStack {
                                        Text(voice.title).frame(width: 70, alignment: .leading)
                                        ForEach(0..<(authoredGrid(beatIndex) / 4), id: \.self) { slot in
                                            let step = beatIndex * 12 + slot * (12 / (authoredGrid(beatIndex) / 4))
                                            let existing = templateDraft.first(where: { $0.step == step && $0.instrument == voice })
                                            Button(existing == nil ? "·" : (existing?.accent == true ? ">" : "●")) { toggleAuthoredNote(beat: beatIndex, slot: slot, voice: voice) }
                                                .buttonStyle(.bordered).accessibilityLabel("\(existing == nil ? "Add" : "Remove") \(voice.title) on beat \(beatIndex + 1), slot \(slot + 1)")
                                        }
                                    }
                                }
                            }
                        }
                        Button("Save custom mixed-grid phrase", action: saveAuthoredTemplate).disabled(templateDraft.isEmpty)
                    }
                    Button("Save current \(templateBars)-measure phrase") { saveCurrentTemplate() }.disabled(controller.active || controller.exercise == nil)
                    if !customTemplates.isEmpty { Text("\(customTemplates.count) saved templates · select one under Exercise source to reuse it.").font(.caption) }
                    TextField("Phrase pack name", text: $phrasePackName).textFieldStyle(.roundedBorder)
                    Button("Create share code") { createPhrasePackCode() }.disabled(customTemplates.isEmpty)
                    if !phrasePackCode.isEmpty { ShareLink(item: phrasePackCode) { Label("Share phrase pack", systemImage: "square.and.arrow.up") }; Text(phrasePackCode).textSelection(.enabled).font(.caption2) }
                    TextField("Paste DH-SP1 phrase pack code", text: $phrasePackInput, axis: .vertical).lineLimit(2...4).textFieldStyle(.roundedBorder)
                    Button("Import phrase pack") { importPhrasePackCode() }.disabled(phrasePackInput.isEmpty)
                    if !templateStatus.isEmpty { Text(templateStatus).font(.caption).accessibilityAddTraits(.updatesFrequently) }
                }
                Picker("Level", selection: $settings.level) { ForEach(LearnerLevel.allCases) { Text($0.rawValue).tag($0) } }
                Stepper("Tempo: \(settings.bpm) quarter-note BPM", value: $settings.bpm, in: 40...200)
                Picker("Tempo shape", selection: $settings.tempoShape) {
                    Text("Steady · \(settings.bpm) BPM").tag("steady")
                    Text("Accelerando · +20 BPM").tag("accelerando")
                    Text("Ritardando · −20 BPM").tag("ritardando")
                }
                Picker("Exercise length", selection: Binding(get: { lengthPreset ?? 0 }, set: { value in lengthPreset = value == 0 ? nil : value; if value > 0 { settings.bars = settings.bars(forDuration: value) } })) {
                    Text("About 30 seconds").tag(30); Text("About 60 seconds").tag(60); Text("About 90 seconds").tag(90); Text("Custom bars").tag(0)
                }
                if lengthPreset == nil { Stepper("Bars: \(settings.bars)", value: Binding(get: { settings.bars }, set: { settings.bars = $0; lengthPreset = nil }), in: 1...80) }
                Text("Performance length: \(estimatedPerformanceLength) at this tempo.").font(.caption)
                Picker("Input", selection: $source) { Text("Touch pads").tag("touch"); Text("Keyboard").tag("keyboard"); Text("MIDI").tag("midi"); Text("Microphone · drum recognition").tag("audio-voices") }
                if source == "audio-voices" {
                    GroupBox("Microphone setup") {
                        Text("Calibrate six isolated strikes for each drum voice on this device. Use headphones while target drums play so they do not feed back into the microphone.").font(.caption)
                        Picker("Voice to calibrate", selection: $microphoneCalibrationVoice) { ForEach(DrumVoice.allCases) { Text($0.title).tag($0) } }
                        HStack {
                            Button(microphone.isListening ? "Stop microphone" : "Start calibration listener", systemImage: microphone.isListening ? "mic.slash" : "mic") {
                                if microphone.isListening { microphone.stop() } else { startMicrophoneCalibration() }
                            }.disabled(controller.active)
                            Button(microphone.calibratingVoice == microphoneCalibrationVoice ? "Calibrating \(microphone.calibrationHitCount)/6" : "Calibrate \(microphoneCalibrationVoice.title)") {
                                microphone.calibrateVoice(microphoneCalibrationVoice)
                            }.disabled(!microphone.isListening || controller.active)
                        }
                        ForEach(DrumVoice.allCases) { voice in
                            Text("\(voice.title): \(microphone.calibratedVoices.contains(voice) ? "calibrated" : "needs calibration")")
                                .font(.caption).foregroundStyle(microphone.calibratedVoices.contains(voice) ? .green : .secondary)
                        }
                        Text(microphone.status).font(.caption).foregroundStyle(.secondary).accessibilityAddTraits(.updatesFrequently)
                        if microphone.isListening && microphone.canClassifyKit { Text("All five voices are ready for recognition.").font(.caption) }
                    }
                }
                Picker("Silent preview", selection: $previewSeconds) { Text("Cold read (0 seconds)").tag(0); Text("5 seconds").tag(5); Text("10 seconds").tag(10) }
                Picker("Count-in bars", selection: $countInBars) { Text("None").tag(0); Text("1 bar").tag(1); Text("2 bars").tag(2) }
                Toggle("Play target drums during the attempt (assisted)", isOn: $playTargetDrums)
                DisclosureGroup("Advanced exercise settings") {
                Picker("Meter", selection: $settings.meter) { ForEach(settings.meters, id: \.self) { Text("\($0) · \(SightSettings.grouping($0))").tag($0) } }
                if settings.level != .beginner { Toggle("Change meter between bars", isOn: Binding(get: { settings.mixedMeters }, set: { settings.mixedMeters = $0; if $0 { settings.mixedSubdivisions = false } })) }
                if settings.level == .beginner { Toggle("Snare only", isOn: $settings.snareOnly) }
                if settings.level == .advanced && SightSettings.denominator(settings.meter) == 4 && !settings.mixedMeters && !settings.mixedSubdivisions { Toggle("Triplets", isOn: $settings.triplets) }
                if settings.level == .advanced && settings.bars > 1 && SightSettings.denominator(settings.meter) == 4 && exerciseOrigin == "generated" {
                    Toggle("Mix eighths, sixteenths, and triplets", isOn: Binding(get: { settings.mixedSubdivisions }, set: { value in
                        settings.mixedSubdivisions = value
                        if value { settings.mixedMeters = false; settings.triplets = false; settings.articulationFocus = nil; settings.rudimentFocus = nil; settings.focusRhythm = "mixed"; settings.style = "varied" }
                    }))
                }
                if settings.level == .advanced {
                    Picker("Rudiment reading", selection: Binding(get: { settings.rudimentFocus ?? "none" }, set: { value in settings.rudimentFocus = value == "none" ? nil : value; if value != "none" { settings.mixedSubdivisions = false; showSticking = true } })) {
                        Text("None").tag("none"); Text("Flams").tag("flam"); Text("Drags").tag("drag"); Text("Buzz rolls").tag("buzz-roll"); Text("Double strokes").tag("double-stroke"); Text("Single paradiddles").tag("paradiddle"); Text("Six-stroke rolls").tag("six-stroke-roll"); Text("Paradiddle-diddles").tag("paradiddle-diddle"); Text("Ratamacues").tag("ratamacue"); Text("Flam accents").tag("flam-accent")
                    }
                    if settings.rudimentFocus != nil { Text("Keyboard and touch require the displayed hand. MIDI and microphone score timing and stroke count without tracking sticking.").font(.caption) }
                }
                if settings.level == .advanced {
                    Toggle("Read ghost, normal, and accented dynamics", isOn: Binding(get: { settings.dynamicsFocus }, set: { value in settings.dynamicsFocus = value }))
                    if settings.dynamicsFocus { Text("MIDI uses calibrated strike velocity. Touch and keyboard use the manual 1–3 dynamic selector. Dynamic accuracy is reported separately from note and timing scores.").font(.caption) }
                }
                Picker("Rhythm focus", selection: $settings.focusRhythm) {
                    Text("Mixed").tag("mixed"); Text("Quarters").tag("quarters"); Text("Eighths").tag("eighths")
                    if settings.level != .beginner { Text("Sixteenths").tag("sixteenths") }
                    if settings.level == .advanced && SightSettings.denominator(settings.meter) == 4 && !settings.mixedMeters && !settings.mixedSubdivisions { Text("Triplets").tag("triplets"); Text("Quintuplets").tag("quintuplets"); Text("Septuplets").tag("septuplets") }
                }
                Picker("Voice focus", selection: $settings.focusVoice) {
                    Text("Mixed voices").tag("mixed")
                    ForEach(DrumVoice.allCases) { voice in Text(voice.title).tag(voice.rawValue) }
                }
                if settings.level != .beginner {
                    Picker("Articulation focus", selection: Binding(get: { settings.articulationFocus ?? "none" }, set: { settings.articulationFocus = $0 == "none" ? nil : $0 })) {
                        Text("None").tag("none")
                        ForEach(["closed-hat", "open-hat", "pedal-hat", "foot-splash", "ride", "crash", "rimshot", "side-stick"], id: \.self) { value in Text(value.replacingOccurrences(of: "-", with: " ")).tag(value) }
                    }
                    Text("Articulation cues are scored from mapped MIDI notes. Other input types keep note and timing scoring only.").font(.caption)
                }
                Picker("Groove and phrase", selection: $settings.style) {
                    Text("Varied reading").tag("varied"); Text("Rock backbeat").tag("rock")
                    if settings.level == .advanced && SightSettings.denominator(settings.meter) == 4 && !settings.mixedMeters && !settings.mixedSubdivisions { Text("Shuffle feel").tag("shuffle") }
                    if settings.level != .beginner { Text("Groove with a fill").tag("fill") }
                    if settings.level != .beginner { Text("Half-time").tag("half-time"); Text("Funk syncopation").tag("funk") }
                    if settings.level == .advanced { Text("Latin groove").tag("latin") }
                }
                if settings.style == "varied" {
                    Picker("Phrase density", selection: $settings.density) { Text("Light · fewer subdivisions").tag("light"); Text("Balanced").tag("balanced"); Text("Dense · more subdivisions").tag("dense") }
                }
                Picker("Reading cues", selection: $cueLevel) { Text("Full legend and pad labels").tag("full"); Text("Compact legend").tag("compact"); Text("Standard notation · no legend").tag("standard"); Text("Fade cues with progress").tag("adaptive") }
                Toggle("Show suggested R/L sticking", isOn: $showSticking)
                Toggle("Hide the moving beat cursor for a challenge", isOn: $hideCursorDuringPlay)
                Toggle("Haptic beat cues on this device", isOn: $hapticCues)
                Picker("Score reveal during the pass", selection: $scoreReveal) {
                    Text("Show the full score").tag("full")
                    Text("Current measure only").tag("current")
                    Text("Current + 1 measure ahead").tag("ahead-1")
                    Text("Current + 2 measures ahead").tag("ahead-2")
                }
                GroupBox("Sound balance") {
                    VStack(alignment: .leading) {
                        Slider(value: $sightLearnerLevel, in: 0...1).accessibilityLabel("Learner drum volume")
                        Text("Your drum hits · \(Int(sightLearnerLevel * 100))%")
                        Slider(value: $sightTargetLevel, in: 0...1).accessibilityLabel("Target drum volume")
                        Text("Reference drums · \(Int(sightTargetLevel * 100))%")
                        Slider(value: $sightClickLevel, in: 0...1).accessibilityLabel("Metronome volume")
                        Text("Metronome · \(Int(sightClickLevel * 100))%")
                        Picker("Click sound", selection: $clickVoiceRaw) { Text("Hi-hat").tag("hihat"); Text("Snare").tag("snare"); Text("Tom").tag("tom") }
                        Toggle("Accent meter groups", isOn: $groupedClickAccents)
                    }
                }
                Picker("Practice set size", selection: $sessionLength) { ForEach([3, 5, 10], id: \.self) { Text("\($0) exercises").tag($0) } }
                Picker("Count-in subdivision", selection: $countInSubdivision) { Text("Quarter notes").tag("quarter"); Text("Eighth notes").tag("eighth"); Text("Sixteenth notes").tag("sixteenth") }
                Text(settings.tempoShape != "steady" ? "Quarter-note tempo changes by measure from \(settings.bpm) to \(controller.exercise?.bpm(forBar: settings.bars - 1) ?? settings.bpm) BPM; count accents follow the meter grouping." : settings.mixedMeters ? "Each measure keeps its own meter grouping; quarter-note BPM stays constant." : "Count accents follow \(settings.meter == "5/4" ? "3+2" : settings.meter == "7/8" ? "2+2+3" : settings.meter == "4/4" ? "2+2" : "the bar downbeat") grouping.").font(.caption)
                Toggle("Speak the count-in", isOn: $spokenCountIn)
                Toggle("Show live timing feedback on practice retries", isOn: $liveFeedback)
                Toggle("Tempo ladder (+5 BPM after 85%)", isOn: $tempoLadder)
                Toggle("Adaptive progression after first reads", isOn: $adaptiveMode)
                if source == "midi" {
                    Button("Refresh MIDI devices") {
                        let sources = midi.refreshAvailableSources()
                        if !sources.contains(where: { $0.id == selectedMidiSourceID }) { selectedMidiSourceID = sources.first?.id ?? "" }
                    }
                    if !midi.availableSources.isEmpty {
                        Picker("MIDI device", selection: $selectedMidiSourceID) {
                            ForEach(midi.availableSources) { input in Text(input.name).tag(input.id) }
                        }
                        Text("Input health: \(midi.connectedSources.contains(selectedMidiSourceID) ? "connected" : "disconnected") · \(DrumVoice.allCases.filter { midi.noteNumbers[$0] != nil }.count)/5 voices mapped · \(midiCalibrationSummary).")
                            .font(.caption).accessibilityIdentifier("sight-input-health")
                        Button("Connect selected MIDI device") {
                            guard !selectedMidiSourceID.isEmpty else { return }
                            midi.connectSelectedSource(selectedMidiSourceID) { voice, at, velocity, sourceID, articulation in
                                receiveSightMIDIHit(voice, at: at, velocity: velocity, sourceID: sourceID, articulation: articulation)
                            }
                        }
                        ForEach(DrumVoice.allCases) { voice in
                            HStack {
                                Stepper("\(voice.title) MIDI note: \(midi.noteNumbers[voice] ?? 0)", value: Binding(get: { midi.noteNumbers[voice] ?? 0 }, set: { _ = midi.setNote($0, for: voice) }), in: 0...127)
                                Button("Learn") { midi.learnNextNote(for: voice) }.disabled(midi.connectedSources.isEmpty)
                            }
                            if settings.dynamicsFocus {
                                HStack {
                                    Text("\(voice.title) dynamics: \(NativeMIDIVelocityCalibration.range(for: selectedMidiSourceID, voice: voice) == nil ? "needs calibration" : "calibrated")").font(.caption)
                                    Spacer()
                                    Button(velocityCalibrationVoice == voice && velocityCalibrationStage != nil ? "Cancel" : "Calibrate") {
                                        if velocityCalibrationVoice == voice && velocityCalibrationStage != nil { velocityCalibrationStage = nil; velocityCalibrationSamples = []; velocityCalibrationSoftMedian = nil }
                                        else { velocityCalibrationVoice = voice; velocityCalibrationStage = "soft"; velocityCalibrationSamples = []; velocityCalibrationSoftMedian = nil; velocityCalibrationStatus = "Strike five soft \(voice.title) hits." }
                                    }.disabled(!midi.connectedSources.contains(selectedMidiSourceID) || controller.active)
                                }
                            }
                        }
                        if settings.dynamicsFocus { Text(velocityCalibrationStatus.isEmpty ? "Calibrate five soft hits, then five accented hits for each voice. Your device-specific velocity range maps those to ghost, normal, and accented strokes." : velocityCalibrationStatus).font(.caption).accessibilityAddTraits(.updatesFrequently) }
                        Button("Restore default pad mapping") { midi.restoreDefaultNotes() }
                        if let articulation = settings.articulationFocus {
                            let note = midi.articulationNotes[articulation] ?? -1
                            Stepper(note < 0 ? "\(articulation.replacingOccurrences(of: "-", with: " ")) MIDI note: unmapped" : "\(articulation.replacingOccurrences(of: "-", with: " ")) MIDI note: \(note)", value: Binding(get: { midi.articulationNotes[articulation] ?? -1 }, set: { _ = midi.setArticulationNote($0, for: articulation) }), in: -1...127)
                                .accessibilityLabel("MIDI note for \(articulation.replacingOccurrences(of: "-", with: " ")); minus one means unmapped")
                        }
                        Slider(value: Binding(get: { midiCorrection }, set: { NativeMIDICalibration.save($0, for: selectedMidiSourceID) }), in: -250...250, step: 5)
                            .accessibilityLabel("Selected MIDI device timing correction")
                        Text("Device timing correction: \(Int(midiCorrection)) ms")
                        Button("Estimate input timing correction") {
                            midiReadinessRemaining = []; midiReadinessVerified = []
                            controller.startMIDITimingCalibration(sourceID: selectedMidiSourceID, bpm: settings.bpm)
                        }.disabled(midi.connectedSources.isEmpty || selectedMidiSourceID.isEmpty)
                        Text("Tap the mapped snare on eight clicks after the count-in. The median offset includes device delay and tap consistency.").font(.caption)
                        Button("Run MIDI readiness check") { startMIDIReadinessCheck() }.disabled(midi.connectedSources.isEmpty)
                        if !midiReadinessRemaining.isEmpty { Text("Confirmed: \(midiReadinessVerified.map(\.title).joined(separator: ", ")). Strike \(midiReadinessRemaining[0].title) next.") }
                        else if !midiReadinessVerified.isEmpty { Text("All \(midiReadinessVerified.count) drum voices responded. Saved correction: \(Int(midiCorrection)) ms.") }
                    }
                    Text(midi.status).font(.caption)
                }
                Text("Pad note mapping and latency correction are saved on this device for the selected MIDI source.").font(.caption)
                }
            }
        }
    }
    private func cleanupSightReading() {
        controller.stop()
        midi.stop()
        microphone.stop()
    }

    private func handleKeyboardPress(_ press: KeyPress) -> KeyPress.Result {
        guard source == "keyboard", controller.phase == .playing, press.modifiers.isEmpty else { return .ignored }
        let key = press.characters.lowercased()
        if settings.dynamicsFocus {
            if key == "1" { dynamicIntent = "ghost"; return .handled }
            if key == "2" { dynamicIntent = "normal"; return .handled }
            if key == "3" { dynamicIntent = "accent"; return .handled }
        }
        if settings.rudimentFocus != nil, key == "r" || key == "l" {
            controller.hit(.snare, source: "keyboard", correctionMs: touchCorrection, sticking: key.uppercased())
            return .handled
        }
        let voices: [String: DrumVoice] = [" ": .kick, "f": .snare, "j": .hihat, "k": .tom, "l": .crash]
        guard let voice = voices[key] else { return .ignored }
        controller.hit(voice, source: "keyboard", correctionMs: touchCorrection, velocity: settings.dynamicsFocus ? manualDynamicVelocity : nil)
        return .handled
    }

    private var learningPathPanel: some View {
        let index = SightLearningPath.nextIndex(in: controller.history)
        return GroupBox("Learning path") {
            VStack(alignment: .leading) {
                if index < SightLearningPath.steps.count {
                    let step = SightLearningPath.steps[index]
                    Text("Step \(index + 1) of \(SightLearningPath.steps.count) · \(step.title). First readings of 80% complete a step.")
                    ProgressView(value: Double(index), total: Double(SightLearningPath.steps.count))
                    Button("Start this learning-path step") { settings = step.settings.normalized }
                } else {
                    Text("All reading foundations complete. Keep practicing at your preferred tempo or level.")
                    ProgressView(value: 1)
                }
            }
        }
    }
    private var history: some View {
        let rows = controller.history.filter { row in
            row.classification == "reading" && (historyLevel == "Any" || row.settings.level.rawValue == historyLevel)
                && (historyMeter == "Any" || (historyMeter == "Mixed" ? row.settings.mixedMeters : row.settings.meter == historyMeter)) && (historyInput == "Any" || row.source == historyInput)
                && (historyTempo == "Any" || historyTempo == "under80" && row.settings.bpm < 80 || historyTempo == "80to119" && row.settings.bpm >= 80 && row.settings.bpm < 120 || historyTempo == "120plus" && row.settings.bpm >= 120)
        }
        let practice = controller.history.filter { $0.classification != "reading" }
        let recent = Array(rows.suffix(10))
        let fluencyNames = ["quarters", "eighths", "sixteenths", "triplets", "quintuplets", "septuplets", "syncopation", "rests"]
        let fluencySummary = fluencyNames.compactMap { name -> String? in
            let values = rows.compactMap { $0.fluency?[name] }
            guard !values.isEmpty else { return nil }
            return "\(name): \(values.reduce(0, +) / values.count)%"
        }
        let voiceSummary = DrumVoice.allCases.compactMap { voice -> (voice: DrumVoice, average: Int, samples: Int)? in
            let values = rows.compactMap { attempt -> Int? in
                guard let value = attempt.voiceScores?[voice.rawValue], (0...100).contains(value) else { return nil }
                return value
            }
            guard !values.isEmpty else { return nil }
            return (voice, values.reduce(0, +) / values.count, values.count)
        }
        let spreads = rows.compactMap(\.timingSpreadMs)
        let averageSpread = spreads.isEmpty ? nil : spreads.reduce(0, +) / spreads.count
        let pulseSamples = rows.compactMap(\.pulseRecovery)
        let averagePulse = pulseSamples.isEmpty ? nil : pulseSamples.reduce(0, +) / pulseSamples.count
        let confidenceSamples = rows.filter { $0.confidence != nil }
        let confidenceBias = confidenceSamples.isEmpty ? nil : confidenceSamples.reduce(0) { $0 + (($1.confidence ?? 3) * 20 - $1.accuracy) } / confidenceSamples.count
        let variety = SightAnalytics.varietySummary(controller.history)
        let coverageGap = SightAnalytics.leastPracticedSettings(current: settings, history: controller.history)
        let early = rows.reduce(0) { $0 + ($1.earlyHits ?? 0) }
        let late = rows.reduce(0) { $0 + ($1.lateHits ?? 0) }
        let progressKeys = Array(Set(rows.map { row in
            let rhythm = row.settings.mixedSubdivisions ? "mixed grids" : row.settings.focusRhythm
            return "\(row.settings.mixedMeters ? "Mixed" : row.settings.meter)|\(rhythm)|\(row.settings.tempoShape)"
        })).sorted()
        return VStack(alignment: .leading) {
            Text("Progress insights").font(.title2)
            Picker("Level filter", selection: $historyLevel) { Text("Any level").tag("Any"); ForEach(LearnerLevel.allCases) { Text($0.rawValue).tag($0.rawValue) } }
            Picker("Meter filter", selection: $historyMeter) { Text("Any meter").tag("Any"); ForEach(["2/4", "3/4", "4/4", "5/4", "6/8", "7/8", "9/8", "12/8", "Mixed"], id: \.self) { Text($0).tag($0) } }
            Picker("Input filter", selection: $historyInput) { Text("Any input").tag("Any"); Text("Touch").tag("touch"); Text("Keyboard").tag("keyboard"); Text("MIDI").tag("midi"); Text("Microphone").tag("audio-voices") }
            Picker("Tempo filter", selection: $historyTempo) { Text("Any tempo").tag("Any"); Text("Under 80").tag("under80"); Text("80–119").tag("80to119"); Text("120+").tag("120plus") }
            Text("\(rows.count) first readings · \(rows.count < 3 ? "early estimate" : "trend") · " + (rows.isEmpty ? "Complete a reading to start a trend." : "\(rows.reduce(0) { $0 + $1.accuracy } / rows.count)% average accuracy") + " · \(practice.count) practice/assisted shown separately.")
            Text("Timing consistency · \(averageSpread.map { "\($0) ms average spread" } ?? "matched hits will build this trend") · \(early) early · \(late) late.").font(.caption)
            Text("Pulse recovery after errors · \(averagePulse.map { "\($0)% average across \(pulseSamples.count) reads" } ?? "no first-read samples yet") · confidence calibration · \(confidenceBias.map { "\(abs($0)) points \($0 > 0 ? "overconfident" : $0 < 0 ? "underconfident" : "well matched") on average" } ?? "record a confidence check to begin").").font(.caption)
            Text("Phrase variety · \(variety.uniquePhrases) unique phrases across \(variety.attempts) first reads · \(variety.meters) meters · \(variety.rhythmSettings) meter/rhythm pairs · \(variety.styles) styles.").font(.caption)
            Button("Try a coverage gap: \(coverageGap.meter) \(coverageGap.focusRhythm)") { settings = coverageGap; controller.fresh(coverageGap) }
            if !fluencySummary.isEmpty { Text("Rhythm fluency · " + fluencySummary.joined(separator: " · ")).font(.caption) }
            if !voiceSummary.isEmpty {
                GroupBox("First-read accuracy by drum voice") {
                    ForEach(voiceSummary, id: \.voice) { item in
                        Text("\(item.voice.title) · \(item.average)% across \(item.samples) first reads")
                    }
                }
            } else { Text("Voice-specific trends will appear as new first reads are recorded.").font(.caption) }
            if !progressKeys.isEmpty {
                VStack(alignment: .leading, spacing: 8) {
                    Text("Progress map · first-read accuracy by meter, rhythm, and tempo").font(.headline)
                    HStack { Text("Meter · rhythm").frame(maxWidth: .infinity, alignment: .leading); ForEach(["Under 80", "80–119", "120+"], id: \.self) { Text($0).font(.caption).frame(maxWidth: .infinity) } }
                    ForEach(progressKeys, id: \.self) { key in
                        let parts = key.split(separator: "|").map(String.init)
                        let meter = parts.first ?? "4/4", rhythm = parts.count > 1 ? parts[1] : "mixed", shape = parts.last ?? "steady"
                        HStack(spacing: 4) {
                            Text("\(meter) · \(rhythm) · \(shape)").font(.caption).frame(maxWidth: .infinity, alignment: .leading)
                            ForEach(["under80", "80to119", "120plus"], id: \.self) { band in
                                let matches = rows.filter { row in
                                    (row.settings.mixedMeters ? "Mixed" : row.settings.meter) == meter && (row.settings.mixedSubdivisions ? "mixed grids" : row.settings.focusRhythm) == rhythm && row.settings.tempoShape == shape && (band == "under80" ? row.settings.bpm < 80 : band == "80to119" ? row.settings.bpm >= 80 && row.settings.bpm < 120 : row.settings.bpm >= 120)
                                }
                                let average = matches.isEmpty ? nil : matches.reduce(0) { $0 + $1.accuracy } / matches.count
                                let label = average.map { "\($0)% · \(matches.count)" } ?? "—"
                                let accessibilityText = average.map { "\($0) percent from \(matches.count) first readings" } ?? "No first readings"
                                let color: Color = if let average { average >= 85 ? .green.opacity(0.18) : average >= 70 ? .orange.opacity(0.18) : .red.opacity(0.14) } else { .secondary.opacity(0.08) }
                                Text(label).font(.caption).frame(maxWidth: .infinity).padding(.vertical, 7)
                                    .background(color, in: RoundedRectangle(cornerRadius: 6))
                                    .accessibilityLabel(accessibilityText)
                            }
                        }
                    }
                }
                .accessibilityElement(children: .contain)
            }
            if !recent.isEmpty {
                HStack(alignment: .bottom, spacing: 6) {
                    ForEach(Array(recent.enumerated()), id: \.offset) { element in
                        let row = element.element
                        RoundedRectangle(cornerRadius: 3).fill(Color.red).frame(maxWidth: .infinity).frame(height: max(6, CGFloat(row.accuracy)))
                            .accessibilityLabel("\(row.accuracy) percent at \(row.settings.bpm) BPM")
                    }
                }.frame(height: 100, alignment: .bottom).accessibilityElement(children: .contain)
                Text("Recent first-reading accuracy, oldest to newest.").font(.caption)
            }
            DisclosureGroup("Latest attempts (\(controller.history.count)/100)") {
                ForEach(controller.history.reversed()) { row in let meterLabel = row.settings.mixedMeters ? SightExercise.generate(row.settings, seed: row.seed).meters.joined(separator: " → ") : row.settings.meter; Text("\(row.settings.level.rawValue) · \(meterLabel) · \(row.settings.bpm) BPM · \(row.source) · \(row.classification) · \(row.accuracy)%\(row.confidence.map { " · confidence \($0)/5" } ?? "")\(row.pulseRecovery.map { " · \($0)% pulse recovery" } ?? "")") }
            }
        }
    }
    private var goalPanel: some View {
        let completed = goal.map { value in controller.history.filter(value.contains).count } ?? 0
        return GroupBox("Practice goal") {
            VStack(alignment: .leading) {
                if let goal {
                    Text("\(completed) of \(goal.targetReads) first readings at \(goal.accuracy)% or higher · \(goal.level.rawValue), \(goal.focusRhythm) in \(goal.meter) at \(goal.bpm) BPM")
                    ProgressView(value: Double(min(completed, goal.targetReads)), total: Double(goal.targetReads))
                    Button("Run five-step goal study path") { controller.startGoalPath(goal); settings = controller.exercise?.settings ?? settings }
                    Button("Remove goal") { self.goal = nil; try? SightHistory.writeGoal(nil); goalStatus = "Goal removed." }
                } else { Text("Set a rhythm and tempo target for your next few reading sessions.") }
                Picker("Goal level", selection: $goalDraft.level) { ForEach(LearnerLevel.allCases) { Text($0.rawValue).tag($0) } }
                Picker("Goal meter", selection: $goalDraft.meter) { ForEach(goalMeters, id: \.self) { Text($0).tag($0) } }
                Stepper("Goal tempo: \(goalDraft.bpm) BPM", value: $goalDraft.bpm, in: 40...200)
                Picker("Goal rhythm", selection: $goalDraft.focusRhythm) {
                    Text("Mixed").tag("mixed"); Text("Quarters").tag("quarters"); Text("Eighths").tag("eighths")
                    if goalDraft.level != .beginner { Text("Sixteenths").tag("sixteenths") }
                    if goalDraft.level == .advanced && SightSettings.denominator(goalDraft.meter) == 4 { Text("Triplets").tag("triplets"); Text("Quintuplets").tag("quintuplets"); Text("Septuplets").tag("septuplets") }
                }
                Stepper("Accuracy target: \(goalDraft.accuracy)%", value: $goalDraft.accuracy, in: 50...100)
                Stepper("First readings to complete: \(goalDraft.targetReads)", value: $goalDraft.targetReads, in: 1...20)
                Button(goal == nil ? "Save goal" : "Update goal") { saveGoal() }
                Text(goalStatus).font(.caption).accessibilityIdentifier("sight-goal-status")
            }
        }
    }
    private var goalMeters: [String] {
        let level = goalDraft.level
        return SightSettings(level: level).meters
    }
    private func suggestionLabel(_ suggested: SightSettings) -> String {
        if suggested.bpm != settings.bpm { return "Use suggested tempo: \(suggested.bpm) BPM" }
        if suggested.level != settings.level { return "Use suggested level: \(suggested.level.rawValue)" }
        return "Use suggested rhythm: \(suggested.focusRhythm.capitalized)"
    }
    private func saveGoal() {
        if !goalMeters.contains(goalDraft.meter) { goalDraft.meter = goalMeters.first ?? "4/4" }
        if !goalDraft.valid { goalStatus = "Choose a supported level, meter, and rhythm."; return }
        do { try SightHistory.writeGoal(goalDraft); goal = goalDraft; goalStatus = "Goal saved on this device." }
        catch { goalStatus = "Goal could not be saved." }
    }
    private func startMIDIReadinessCheck() {
        guard !midi.connectedSources.isEmpty else { controller.message = "Connect the selected MIDI device before checking pads."; return }
        midiReadinessVerified = []
        midiReadinessRemaining = DrumVoice.allCases
        controller.message = "Readiness check: strike the \(midiReadinessRemaining[0].title) pad."
    }
    private func exportBaseName(_ exercise: SightExercise) -> String {
        let source = exercise.sourceLabel ?? "sight-reading"
        let words = source.split(whereSeparator: { !$0.isLetter && !$0.isNumber }).map(String.init)
        let slug = words.joined(separator: "-").lowercased()
        return "\(slug.isEmpty ? "sight-reading" : String(slug.prefix(80)))-\(exercise.seed)"
    }
    @MainActor private func writeExport(_ data: Data, exercise: SightExercise, fileType: String) -> URL? {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("\(exportBaseName(exercise)).\(fileType)")
        do { try data.write(to: url, options: .atomic); return url }
        catch { controller.message = "Could not prepare the \(fileType.uppercased()) export."; return nil }
    }
    @MainActor private func makeMIDIFile(_ exercise: SightExercise) -> URL? {
        typealias Event = (tick: Int, order: Int, bytes: [UInt8])
        var events: [Event] = []
        func variableLength(_ input: Int) -> [UInt8] {
            var value = max(0, input), buffer = value & 0x7f
            value >>= 7
            while value > 0 { buffer = (buffer << 8) | ((value & 0x7f) | 0x80); value >>= 7 }
            var bytes: [UInt8] = []
            while true { bytes.append(UInt8(buffer & 0xff)); if buffer & 0x80 != 0 { buffer >>= 8 } else { break } }
            return bytes
        }
        func addTempo(_ bar: Int) {
            let micros = 60_000_000 / max(1, exercise.bpm(forBar: bar))
            events.append((Int((exercise.startBeatForBar(bar) * 480).rounded()), -2, [0xff, 0x51, 0x03, UInt8((micros >> 16) & 0xff), UInt8((micros >> 8) & 0xff), UInt8(micros & 0xff)]))
        }
        let trackName = Array("Drum Hero sight reading".utf8)
        events.append((0, -3, [0xff, 0x03] + variableLength(trackName.count) + trackName))
        var previousMeter = ""
        for bar in 0..<exercise.settings.bars {
            addTempo(bar)
            let meter = exercise.meterForBar(bar)
            if meter != previousMeter {
                let components = meter.split(separator: "/").compactMap { Int($0) }
                let numerator = components.first ?? 4, denominator = components.dropFirst().first ?? 4
                let exponent = Int(log2(Double(max(1, denominator))).rounded())
                let tick = Int((exercise.startBeatForBar(bar) * 480).rounded())
                events.append((tick, -1, [0xff, 0x58, 0x04, UInt8(numerator & 0xff), UInt8(exponent & 0xff), 24, 8]))
                previousMeter = meter
            }
        }
        let notes: [DrumVoice: UInt8] = [.kick: 36, .snare: 38, .hihat: 42, .tom: 50, .crash: 49]
        for hit in exercise.hits {
            let globalBeat = Double(hit.step) * 4 / Double(exercise.subdivision)
            let bar = exercise.barIndex(forBeat: globalBeat)
            let localStep = hit.step - exercise.startStepForBar(bar)
            let tick = Int(((exercise.startBeatForBar(bar) + Double(localStep) * 4 / Double(exercise.subdivision)) * 480).rounded())
            let velocity = UInt8(max(1, min(127, hit.velocityTarget ?? (hit.accent ? 110 : 85))))
            guard let note = notes[hit.instrument] else { continue }
            events.append((tick, 1, [0x99, note, velocity]))
            events.append((tick + 60, 0, [0x89, note, 0]))
        }
        events.sort { $0.tick == $1.tick ? $0.order < $1.order : $0.tick < $1.tick }
        var track: [UInt8] = [], previousTick = 0
        for event in events {
            track.append(contentsOf: variableLength(event.tick - previousTick))
            track.append(contentsOf: event.bytes)
            previousTick = event.tick
        }
        track.append(contentsOf: [0x00, 0xff, 0x2f, 0x00])
        var file: [UInt8] = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 1, 0xe0, 0x4d, 0x54, 0x72, 0x6b]
        file.append(contentsOf: [UInt8((track.count >> 24) & 0xff), UInt8((track.count >> 16) & 0xff), UInt8((track.count >> 8) & 0xff), UInt8(track.count & 0xff)])
        file.append(contentsOf: track)
        return writeExport(Data(file), exercise: exercise, fileType: "mid")
    }
    @MainActor private func makeMusicXMLFile(_ exercise: SightExercise) -> URL? {
        func escape(_ value: String) -> String { value.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;").replacingOccurrences(of: ">", with: "&gt;").replacingOccurrences(of: "\"", with: "&quot;").replacingOccurrences(of: "'", with: "&apos;") }
        let voices = DrumVoice.allCases
        let notes: [DrumVoice: Int] = [.kick: 36, .snare: 38, .hihat: 42, .tom: 50, .crash: 49]
        let pitches: [DrumVoice: (String, Int)] = [.kick: ("F", 4), .snare: ("C", 5), .hihat: ("G", 5), .tom: ("D", 5), .crash: ("A", 5)]
        let instruments = voices.enumerated().map { index, voice in
            "<score-instrument id=\"P1-I\(index + 1)\"><instrument-name>\(voice.title)</instrument-name></score-instrument>"
        }.joined()
        let midiInstruments = voices.enumerated().map { index, voice in
            "<midi-instrument id=\"P1-I\(index + 1)\"><midi-channel>10</midi-channel><midi-program>1</midi-program><midi-unpitched>\((notes[voice] ?? 38) + 1)</midi-unpitched></midi-instrument>"
        }.joined()
        let divisions = exercise.subdivision
        var measures: [String] = []
        for bar in 0..<exercise.settings.bars {
            let meter = exercise.meterForBar(bar).split(separator: "/").compactMap { Int($0) }
            let numerator = meter.first ?? 4, denominator = meter.dropFirst().first ?? 4
            let length = exercise.stepsForBar(bar), start = exercise.startStepForBar(bar), end = start + length
            let measureTicks = Int((exercise.beatsForBar(bar) * Double(divisions)).rounded())
            let bpm = exercise.bpm(forBar: bar)
            var body = "<attributes><divisions>\(divisions)</divisions><time><beats>\(numerator)</beats><beat-type>\(denominator)</beat-type></time><clef><sign>percussion</sign><line>2</line></clef></attributes><direction placement=\"above\"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>\(bpm)</per-minute></metronome></direction-type><sound tempo=\"\(bpm)\"/></direction>"
            let hits = Dictionary(grouping: exercise.hits.filter { $0.step >= start && $0.step < end }, by: \.step)
            let positions = hits.keys.sorted()
            var cursor = 0
            func rest(_ duration: Int) -> String { "<note><rest/><duration>\(duration)</duration><voice>1</voice></note>" }
            for (positionIndex, absoluteStep) in positions.enumerated() {
                let local = absoluteStep - start
                if local > cursor { body += rest((local - cursor) * 4) }
                let stepHits = (hits[absoluteStep] ?? []).sorted { voices.firstIndex(of: $0.instrument)! < voices.firstIndex(of: $1.instrument)! }
                let next = positionIndex + 1 < positions.count ? positions[positionIndex + 1] - start : length
                let subdivision = exercise.subdivision == 48 ? (stepHits.first?.sightSubdivision ?? exercise.grid(forStep: absoluteStep) ?? 16) : exercise.subdivision
                let nominalSteps = exercise.subdivision == 48 ? max(1, 48 / max(1, subdivision)) : 1
                let durationSteps = max(1, min(nominalSteps, min(next - local, length - local)))
                let duration = durationSteps * 4
                for (hitIndex, hit) in stepHits.enumerated() {
                    let pitch = pitches[hit.instrument] ?? ("C", 5)
                    let instrumentIndex = voices.firstIndex(of: hit.instrument) ?? 1
                    let notehead = [.hihat, .crash].contains(hit.instrument) ? "<notehead>x</notehead>" : ""
                    let accent = hit.accent ? "<notations><articulations><accent/></articulations></notations>" : ""
                    let chord = hitIndex > 0 ? "<chord/>" : ""
                    let type: String
                    let tuplet: String
                    if subdivision == 20 || subdivision == 28 {
                        type = "<type>16th</type>"
                        let actual = subdivision == 20 ? 5 : 7
                        tuplet = "<time-modification><actual-notes>\(actual)</actual-notes><normal-notes>4</normal-notes></time-modification>"
                    } else if subdivision == 12 {
                        type = "<type>eighth</type>"
                        tuplet = "<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>"
                    } else {
                        type = subdivision >= 16 ? "<type>16th</type>" : subdivision == 8 ? "<type>eighth</type>" : "<type>quarter</type>"
                        tuplet = ""
                    }
                    body += "<note>\(chord)<unpitched><display-step>\(pitch.0)</display-step><display-octave>\(pitch.1)</display-octave></unpitched><instrument id=\"P1-I\(instrumentIndex + 1)\"/><duration>\(duration)</duration><voice>1</voice>\(type)\(tuplet)\(notehead)\(accent)</note>"
                }
                cursor = local + durationSteps
            }
            if cursor < length { body += rest((length - cursor) * 4) }
            if positions.isEmpty { body = "<attributes><divisions>\(divisions)</divisions><time><beats>\(numerator)</beats><beat-type>\(denominator)</beat-type></time><clef><sign>percussion</sign><line>2</line></clef></attributes><direction placement=\"above\"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>\(bpm)</per-minute></metronome></direction-type><sound tempo=\"\(bpm)\"/></direction>" + rest(measureTicks) }
            measures.append("<measure number=\"\(bar + 1)\">\(body)</measure>")
        }
        let title = escape(exercise.sourceLabel ?? "Drum Hero sight-reading exercise")
        let xml = "<?xml version=\"1.0\" encoding=\"UTF-8\"?><score-partwise version=\"4.0\"><work><work-title>\(title)</work-title></work><identification><encoding><software>Drum Hero</software></encoding></identification><part-list><score-part id=\"P1\"><part-name>Drum Set</part-name>\(instruments)\(midiInstruments)</score-part></part-list><part id=\"P1\">\(measures.joined())</part></score-partwise>"
        return writeExport(Data(xml.utf8), exercise: exercise, fileType: "musicxml")
    }
    @MainActor private func makePrintablePDF(_ exercise: SightExercise, showSticking: Bool) -> URL? {
        let imageRenderer = ImageRenderer(content: SightStaff(exercise: exercise, beat: nil, showSticking: showSticking).frame(width: 980, height: CGFloat(170 * exercise.settings.bars)))
        guard let image = imageRenderer.uiImage else { return nil }
        let page = CGRect(x: 0, y: 0, width: 612, height: 792)
        let pdf = UIGraphicsPDFRenderer(bounds: page).pdfData { context in
            context.beginPage()
            let title = "Drum Hero sight-reading exercise"
            let endBPM = exercise.bpm(forBar: exercise.settings.bars - 1)
            let tempoLabel = exercise.settings.tempoShape == "steady" ? "\(exercise.settings.bpm)" : "\(exercise.settings.bpm)→\(endBPM)"
            let subdivisionLabel = exercise.settings.mixedSubdivisions ? " · mixed eighth, triplet, and sixteenth grids" : ""
            let details = "\(exercise.settings.level.rawValue) · \(exercise.settings.mixedMeters ? exercise.meters.joined(separator: " → ") : exercise.settings.meter) · \(tempoLabel) quarter-note BPM · \(exercise.settings.bars) bars\(subdivisionLabel)"
            title.draw(at: CGPoint(x: 36, y: 32), withAttributes: [.font: UIFont.boldSystemFont(ofSize: 18)])
            details.draw(at: CGPoint(x: 36, y: 60), withAttributes: [.font: UIFont.systemFont(ofSize: 12)])
            let rect = CGRect(x: 24, y: 92, width: 564, height: 560)
            image.draw(in: rect)
            "Legend: Kick, Snare, Hi-hat, Tom, Crash · > marks an accent · quarter-note BPM".draw(at: CGPoint(x: 36, y: 680), withAttributes: [.font: UIFont.systemFont(ofSize: 10)])
        }
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("DrumHero-Sight-\(exercise.seed).pdf")
        do { try pdf.write(to: url); return url } catch { controller.message = "Could not create the printable score."; return nil }
    }
}

private struct SightStaffSystem: View {
    let exercise: SightExercise
    let bars: [Int]
    let beat: Double?
    let measureWidth: CGFloat
    let measureHeight: CGFloat
    let rated: [RatedHit]
    let showSticking: Bool
    let showCursor: Bool
    let revealWindow: String

    var body: some View {
        HStack(spacing: 0) {
            ForEach(bars, id: \.self) { bar in
                SightStaff(
                    exercise: exercise,
                    beat: beat,
                    displayBar: bar,
                    rated: rated,
                    showSticking: showSticking,
                    showCursor: showCursor,
                    revealWindow: revealWindow
                )
                .accessibilityHidden(true)
                .frame(width: measureWidth, height: measureHeight)
                .id("sight-bar-\(bar)")
            }
        }
    }
}

/// One staff per measure, with separate hands/feet lanes and the web renderer's positions.
struct SightStaff: View {
    let exercise: SightExercise
    let beat: Double?
    var displayBar: Int? = nil
    var rated: [RatedHit] = []
    var showSticking = false
    var showCursor = true
    var revealWindow = "full"
    private var stickingByHit: [String: String] {
        var result: [String: String] = [:], index = 0
        let hands = exercise.hits.filter { $0.instrument != .kick }.sorted { $0.step != $1.step ? $0.step < $1.step : DrumVoice.allCases.firstIndex(of: $0.instrument)! < DrumVoice.allCases.firstIndex(of: $1.instrument)! }
        for hit in hands {
            result["\(hit.step):\(hit.instrument.rawValue)"] = hit.sticking ?? (index % 2 == 0 ? "R" : "L")
            index += 1
        }
        return result
    }
    private struct Event {
        var step: Int
        var duration: Int
        var hits: [PatternHit]
        var group: Int
        var measureRest = false
    }
    private func group(_ step: Int, meter: String) -> Int {
        let units = exercise.subdivision / 4
        let position = Double(step) / Double(units)
        let starts = SightSettings.groupStarts(meter)
        let total = SightSettings.beatsPerBar(meter)
        let groups = starts.enumerated().map { index, start in (index + 1 < starts.count ? starts[index + 1] : total) - start }
        var end = 0.0
        for (index, duration) in groups.enumerated() { end += duration; if position < end { return index } }
        return groups.count - 1
    }
    private func events(_ bar: Int, feet: Bool) -> [Event] {
        let start = exercise.startStepForBar(bar), barSteps = exercise.stepsForBar(bar), meter = exercise.meterForBar(bar)
        let notes = exercise.hits.filter { $0.step >= start && $0.step < start + barSteps && ($0.instrument == .kick) == feet }
        if notes.isEmpty { return [Event(step: 0, duration: barSteps, hits: [], group: 0, measureRest: true)] }
        var result: [Event] = []
        var step = 0
        while step < barSteps {
            let hits = notes.filter { $0.step - start == step }
            if hits.isEmpty, exercise.subdivision == 48, let grid = exercise.grid(forStep: start + step) {
                let slotSpacing = 48 / grid
                if (step % 12) % slotSpacing != 0 { step += 1; continue }
            }
            var duration = 1
            if hits.isEmpty {
                let grid = exercise.grid(forStep: start + step)
                    let lengths = exercise.subdivision == 48 ? Array(Set([12, 48 / (grid ?? 16), 1])).sorted(by: >) : exercise.subdivision == 12 ? [3, 1] : [20, 28].contains(exercise.subdivision) ? [exercise.subdivision / 4, 1] : [16, 8, 4, 2, 1]
                for length in lengths where step % length == 0 && step + length <= barSteps {
                    let silent = (step..<(step + length)).allSatisfy { candidate in
                        group(candidate, meter: meter) == group(step, meter: meter)
                            && !notes.contains { $0.step - start == candidate }
                            && (exercise.subdivision != 48 || exercise.grid(forStep: start + candidate) == grid)
                    }
                    if silent { duration = length; break }
                }
            }
            result.append(Event(step: step, duration: duration, hits: hits, group: group(step, meter: meter)))
            step += duration
        }
        return result
    }
    private func flags(_ event: Event, barStart: Int) -> Int {
        if exercise.subdivision == 48 {
            let grid = event.hits.first?.sightSubdivision ?? exercise.grid(forStep: barStart + event.step) ?? 16
            if event.hits.isEmpty { return event.duration >= 12 ? 0 : event.duration <= 3 ? 2 : 1 }
            return grid == 16 ? 2 : 1
        }
        if event.hits.isEmpty && [20, 28].contains(exercise.subdivision) { return 0 }
        if exercise.subdivision == 20 { return 1 }
        if exercise.subdivision == 28 { return 2 }
        return max(0, Int(log2(Double(exercise.subdivision) / Double(event.duration) * (exercise.subdivision == 12 ? 2.0 / 3 : 1) / 4).rounded()))
    }
    var body: some View {
        Canvas { context, size in
            let count = displayBar == nil ? exercise.settings.bars : 1
            let rowHeight = size.height / Double(count)
            let positions: [DrumVoice: Double] = [.kick: 3, .snare: -1, .tom: -2, .hihat: -5, .crash: -6]
            for row in 0..<count {
                let bar = displayBar ?? row
                let barStart = exercise.startStepForBar(bar), barSteps = exercise.stepsForBar(bar), meter = exercise.meterForBar(bar)
                let barStartBeat = exercise.startBeatForBar(bar), barBeats = exercise.beatsForBar(bar)
                let top = Double(row) * rowHeight + rowHeight * 0.5
                let scale = rowHeight / 170
                let gap = 10 * scale
                let left = 50.0, right = size.width - 20
                for line in -2...2 {
                    var path = Path(); path.move(to: CGPoint(x: left, y: top + Double(line) * gap)); path.addLine(to: CGPoint(x: right, y: top + Double(line) * gap))
                    context.stroke(path, with: .color(.primary), lineWidth: 1)
                }
                for x in [left, right] {
                    var path = Path(); path.move(to: CGPoint(x: x, y: top - 2 * gap)); path.addLine(to: CGPoint(x: x, y: top + 2 * gap)); context.stroke(path, with: .color(.primary), lineWidth: 1)
                }
                context.draw(Text("Bar \(bar + 1) · \(meter) · \(exercise.bpm(forBar: bar)) BPM").font(.system(size: 10 * scale)), at: CGPoint(x: 115, y: Double(row) * rowHeight + 8 * scale))
                let unitWidth = (right - left - 25) / Double(barSteps)
                for feet in [false, true] {
                    let lane = events(bar, feet: feet)
                    let stemY = top + (feet ? 51 : -38) * scale
                    for (index, event) in lane.enumerated() {
                        let x = left + 20 + Double(event.step) * unitWidth
                        if event.hits.isEmpty {
                            let quarters = exercise.subdivision == 12 && event.duration == 1 ? 0.5 : Double(event.duration) * 4 / Double(exercise.subdivision)
                            var rest = context
                            rest.translateBy(x: event.measureRest ? (left + right) / 2 : x, y: top + (feet ? 34 : 0) * scale)
                            rest.scaleBy(x: scale, y: scale)
                            if event.measureRest || quarters >= 2 {
                                rest.fill(Path(CGRect(x: -5, y: event.measureRest || quarters >= 4 ? 0 : -4, width: 10, height: 4)), with: .color(.primary))
                            } else if quarters >= 0.99 {
                                var path = Path(); path.move(to: CGPoint(x: 1, y: -10)); path.addLine(to: CGPoint(x: -3, y: -4)); path.addLine(to: CGPoint(x: 3, y: 2)); path.addLine(to: CGPoint(x: -2, y: 6)); path.addLine(to: CGPoint(x: 1, y: 11))
                                rest.stroke(path, with: .color(.primary), lineWidth: 2)
                            } else {
                                var stem = Path(); stem.move(to: CGPoint(x: 2, y: -5)); stem.addLine(to: CGPoint(x: -3, y: 10)); rest.stroke(stem, with: .color(.primary), lineWidth: 1.5)
                                let restFlagCount = exercise.subdivision == 48 ? (event.duration <= 3 ? 2 : 1) : (quarters < 0.49 ? 2 : 1)
                                for flag in 0..<restFlagCount {
                                    let y = Double(flag * 5)
                                    rest.fill(Path(ellipseIn: CGRect(x: -3.5, y: -7.5 + y, width: 5, height: 5)), with: .color(.primary))
                                    var path = Path(); path.move(to: CGPoint(x: 0, y: -4 + y)); path.addLine(to: CGPoint(x: 4, y: -8 + y)); rest.stroke(path, with: .color(.primary), lineWidth: 1)
                                }
                            }
                            continue
                        }
                        let stemX = x + (feet ? -4 : 4) * scale
                        let fromY = top + (event.hits.map { positions[$0.instrument] ?? 0 }.min() ?? 0) * gap / 2
                        var stem = Path(); stem.move(to: CGPoint(x: stemX, y: fromY)); stem.addLine(to: CGPoint(x: stemX, y: stemY)); context.stroke(stem, with: .color(.primary), lineWidth: 1)
                        for hit in event.hits {
                            let y = top + (positions[hit.instrument] ?? 0) * gap / 2
                            if hit.instrument == .hihat || hit.instrument == .crash {
                                var cross = Path(); cross.move(to: CGPoint(x: x - 4, y: y - 4)); cross.addLine(to: CGPoint(x: x + 4, y: y + 4)); cross.move(to: CGPoint(x: x - 4, y: y + 4)); cross.addLine(to: CGPoint(x: x + 4, y: y - 4)); context.stroke(cross, with: .color(.primary), lineWidth: 1.7)
                            } else { context.fill(Path(ellipseIn: CGRect(x: x - 5, y: y - 3, width: 10, height: 6)), with: .color(.primary)) }
                            if hit.ghost == true {
                                context.draw(Text("(").font(.system(size: 10 * scale, weight: .bold)), at: CGPoint(x: x - 9 * scale, y: y))
                                context.draw(Text(")").font(.system(size: 10 * scale, weight: .bold)), at: CGPoint(x: x + 9 * scale, y: y))
                            }
                            if hit.accent { context.draw(Text(">").font(.caption), at: CGPoint(x: x, y: top - 48 * scale)) }
                            if let articulation = hit.articulation {
                                let mark = ["flam": "FL", "drag": "DR", "buzz": "BZ"][articulation] ?? ""
                                context.draw(Text(mark).font(.system(size: 8 * scale, weight: .bold)).foregroundColor(.orange), at: CGPoint(x: x - 12 * scale, y: y - 11 * scale))
                            }
                            if let articulation = hit.midiArticulationTarget {
                                let mark: String = ["closed-hat": "CH", "open-hat": "OH", "pedal-hat": "PH", "foot-splash": "FS", "ride": "RY", "crash": "CR", "rimshot": "RS", "side-stick": "SS"][articulation] ?? ""
                                context.draw(Text(mark).font(.system(size: 8 * scale, weight: .bold)).foregroundColor(.purple), at: CGPoint(x: x + 12 * scale, y: y - 11 * scale))
                            }
                            if showSticking, hit.instrument != .kick, let sticking = stickingByHit["\(barStart + event.step):\(hit.instrument.rawValue)"] {
                                context.draw(Text(sticking).font(.system(size: 8 * scale, weight: .bold)).foregroundColor(.blue), at: CGPoint(x: x, y: y + 11 * scale))
                            }
                            if let review = rated.first(where: { $0.step == barStart + event.step && $0.instrument == hit.instrument }) {
                                let color: Color = review.rating == .miss ? .red : (review.offsetMs ?? 0) < -50 ? .blue : (review.offsetMs ?? 0) > 50 ? .orange : .green
                                if review.rating == .miss {
                                    var cross = Path(); cross.move(to: CGPoint(x: x - 7, y: y - 7)); cross.addLine(to: CGPoint(x: x + 7, y: y + 7)); cross.move(to: CGPoint(x: x + 7, y: y - 7)); cross.addLine(to: CGPoint(x: x - 7, y: y + 7)); context.stroke(cross, with: .color(color), lineWidth: 2)
                                } else {
                                    context.stroke(Path(ellipseIn: CGRect(x: x - 8, y: y - 8, width: 16, height: 16)), with: .color(color), lineWidth: 1.7)
                                }
                            }
                        }
                        let next = index + 1 < lane.count ? lane[index + 1] : nil
                        let previous = index > 0 ? lane[index - 1] : nil
                        let eventFlags = flags(event, barStart: barStart)
                        let beamsRight = next.map { !$0.hits.isEmpty && $0.group == event.group ? min(eventFlags, flags($0, barStart: barStart)) : 0 } ?? 0
                        let beamsLeft = previous.map { !$0.hits.isEmpty && $0.group == event.group ? min(eventFlags, flags($0, barStart: barStart)) : 0 } ?? 0
                        for flag in 0..<eventFlags {
                            let y = stemY + Double(flag) * (feet ? -5 : 5) * scale
                            if flag < beamsRight, let next {
                                var beam = Path(); beam.move(to: CGPoint(x: stemX, y: y)); beam.addLine(to: CGPoint(x: left + 20 + Double(next.step) * unitWidth + (feet ? -4 : 4) * scale, y: y)); context.stroke(beam, with: .color(.primary), lineWidth: 3)
                            } else if flag >= beamsLeft {
                                var flagPath = Path(); flagPath.move(to: CGPoint(x: stemX, y: y)); flagPath.addQuadCurve(to: CGPoint(x: stemX + 4, y: y + (feet ? -16 : 16)), control: CGPoint(x: stemX + 12, y: y + (feet ? -8 : 8))); context.stroke(flagPath, with: .color(.primary), lineWidth: 1.5)
                            }
                        }
                    }
                }
                for extra in rated where extra.rating == .extra && exercise.barIndex(forBeat: Double(extra.step ?? -1) * 4 / Double(exercise.subdivision)) == bar {
                    let step = (extra.step ?? barStart) - barStart
                    let x = left + 20 + Double(step) * unitWidth
                    let y = top + (positions[extra.instrument] ?? 0) * gap / 2 - 13 * scale
                    var diamond = Path(); diamond.move(to: CGPoint(x: x, y: y - 5 * scale)); diamond.addLine(to: CGPoint(x: x + 5 * scale, y: y)); diamond.addLine(to: CGPoint(x: x, y: y + 5 * scale)); diamond.addLine(to: CGPoint(x: x - 5 * scale, y: y)); diamond.closeSubpath()
                    context.fill(diamond, with: .color(.purple))
                }
                if exercise.subdivision == 12 {
                    for start in stride(from: 0, to: barSteps, by: 3) { context.draw(Text("3").font(.caption), at: CGPoint(x: left + 20 + Double(start + 1) * unitWidth, y: Double(row) * rowHeight + 25 * scale)) }
                } else if exercise.subdivision == 48 {
                    let firstBeat = Int(exercise.startBeatForBar(bar).rounded())
                    for beatIndex in 0..<Int(ceil(barBeats)) {
                        guard let grids = exercise.beatSubdivisions, firstBeat + beatIndex < grids.count, grids[firstBeat + beatIndex] == 12 else { continue }
                        let x0 = left + 20 + Double(beatIndex * 12) * unitWidth
                        let x1 = x0 + 12 * unitWidth
                        let y = Double(row) * rowHeight + 27 * scale
                        var bracket = Path(); bracket.move(to: CGPoint(x: x0, y: y + 4 * scale)); bracket.addLine(to: CGPoint(x: x0, y: y)); bracket.addLine(to: CGPoint(x: x1, y: y)); bracket.addLine(to: CGPoint(x: x1, y: y + 4 * scale))
                        context.stroke(bracket, with: .color(.primary), lineWidth: 1)
                        context.draw(Text("3").font(.system(size: 9 * scale)), at: CGPoint(x: (x0 + x1) / 2, y: y - 3 * scale))
                    }
                } else if [20, 28].contains(exercise.subdivision) {
                    let tuplet = exercise.subdivision == 20 ? 5 : 7, beatSteps = exercise.subdivision / 4
                    for start in stride(from: 0, to: barSteps, by: beatSteps) {
                        let x0 = left + 20 + Double(start) * unitWidth
                        let x1 = x0 + Double(beatSteps) * unitWidth
                        let y = Double(row) * rowHeight + 27 * scale
                        var bracket = Path(); bracket.move(to: CGPoint(x: x0, y: y + 4 * scale)); bracket.addLine(to: CGPoint(x: x0, y: y)); bracket.addLine(to: CGPoint(x: x1, y: y)); bracket.addLine(to: CGPoint(x: x1, y: y + 4 * scale))
                        context.stroke(bracket, with: .color(.primary), lineWidth: 1)
                        context.draw(Text(String(tuplet)).font(.system(size: 9 * scale)), at: CGPoint(x: (x0 + x1) / 2, y: y - 3 * scale))
                    }
                }
                if let beat, beat >= barStartBeat && beat < barStartBeat + barBeats {
                    let fraction = (beat - barStartBeat) / barBeats
                    let x = left + 20 + fraction * (right - left - 25)
                    context.fill(Path(CGRect(x: left, y: top - 48 * scale, width: right - left, height: 96 * scale)), with: .color(.red.opacity(0.06)))
                    if showCursor { var cursor = Path(); cursor.move(to: CGPoint(x: x, y: top - 40 * scale)); cursor.addLine(to: CGPoint(x: x, y: top + 40 * scale)); context.stroke(cursor, with: .color(.red), lineWidth: 2) }
                }
                if revealWindow != "full" {
                    let currentBar = exercise.barIndex(forBeat: beat ?? 0)
                    let lookahead = revealWindow == "ahead-2" ? 2 : revealWindow == "ahead-1" ? 1 : 0
                    if bar < currentBar || bar > currentBar + lookahead {
                        context.fill(Path(CGRect(x: 0, y: Double(row) * rowHeight, width: size.width, height: rowHeight)), with: .color(Color(uiColor: .systemBackground)))
                        context.draw(Text("Measure hidden · \(revealWindow == "current" ? "current only" : "+\(lookahead) ahead")").font(.system(size: 11 * scale)).foregroundColor(.secondary), at: CGPoint(x: size.width / 2, y: top))
                    }
                }
            }
        }.accessibilityLabel("Percussion staff notation. Counted note descriptions are available below.")
    }
}
