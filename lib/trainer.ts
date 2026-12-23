import { classifyOffset, findClosestExpected, stepDurationMs, summarizeHits } from "./scoring";
import { TRAINER_VOICES, type Groove, type Instrument, type TrainerVoice, type MidiArticulation, type PatternHit, type PracticePattern, type RatedHit, type SessionResult, type TrainerMeasureMap } from "./types";
import { learnerProfileIdFromBrowser, learnerStorageKey } from "./learner-profiles";
import { normalizeTrainerCueSequence } from "./trainer-cue-sequences";

export type TrainerMode = "self" | "scored";
export type TrainerRating = "clean" | "needsWork" | "missed";
export type TrainerSource = "keyboard" | "touch" | "midi" | "audio-timing" | "audio-voices";
export type TrainerFeel = "straight" | "shuffle" | "laid-back" | "shuffle-laid-back";
export type TrainerLimbFocus = "all" | "hands" | "feet";
export type TrainerRound = {
  durationSeconds?: number;
  id: string; patternId: string; patternName: string; bpm: number; playedAt: string;
  mode: TrainerMode; source: TrainerSource | "self"; ratings: TrainerRating[]; repetitions?: number;
  result: SessionResult | null; hits?: RatedHit[]; meter?: string; focusedDrill?: { instrument: TrainerVoice; beat: number; sourceRoundId?: string; sourcePatternId?: string };
  feel?: TrainerFeel; limbFocus?: TrainerLimbFocus; adaptation?: "standard" | "seated" | "single-voice"; swingRatio?: number; pocketMs?: number; learningMode?: string; inputProfile?: string; targetVoice?: Instrument; uncertainDetections?: number; inputClipped?: boolean;
  timingCorrectionMs?: number; timingCalibrated?: boolean;
  variationId?: string;
  backingChallenge?: "rock" | "funk" | "shuffle";
  notes?: string;
  tags?: Array<"warm-up" | "focused" | "teacher" | "recording-review" | "rough-session">;
  voicePractice?: "all" | "single" | "layers";
  voiceFocus?: TrainerVoice;
  voiceLayerCount?: number;
  rudimentHandCheck?: boolean;
  transferFromPatternId?: string;
  /** Compact hit summaries retained when detailed timing ages out of history. */
  compactAnalysis?: TrainerCompactAnalysis;
  /** Per-measure BPM actually used by this round, including an in-round ramp. */
  tempoMap?: number[];
  /** This imported result has score and accuracy only, without per-hit timing. */
  summaryOnly?: true;
};
export type TrainerCompactMetric = { total: number; onTime: number; missed: number; offsetSumMs: number; offsetCount: number };
export type TrainerCompactAnalysis = { version: 1; byVoice: Partial<Record<TrainerVoice, TrainerCompactMetric>>; byBeatVoice: Array<TrainerCompactMetric & { instrument: TrainerVoice; beat: number }> };
export type TrainerPortableRoutine = { name: string; steps: Array<{ patternId: string; bpm: number; repetitions: 4 | 8 | 10 | 16; fillPatternId: string; fillAfterBars: 1 | 2 | 4 }>; gated: boolean; accuracyTarget: 70 | 80 | 85 | 90 | 95; timingTarget: 25 | 35 | 50 | 75 };
export type TrainerPortableCueSequence = { id: string; name: string; cues: Array<{ beat: number; action: "crash" | "loud" | "soft" | "dropout" | "accent-shift"; voice?: TrainerVoice }> };
export type TrainerPortableCoachFeedback = { id: string; takeId: string; patternName: string; bpm: number; receivedAt: string; comments: Array<{ id: string; timeMs: number; note: string; createdAt: string; location?: { bar: number; beat: number; step?: number; voice?: TrainerVoice } }> };
export type TrainerPortableRound = Pick<TrainerRound, "id" | "patternId" | "patternName" | "bpm" | "playedAt" | "mode" | "source" | "ratings" | "repetitions" | "durationSeconds" | "result" | "meter" | "focusedDrill" | "feel" | "limbFocus" | "adaptation" | "variationId" | "backingChallenge" | "notes" | "tags" | "voicePractice" | "voiceFocus" | "voiceLayerCount" | "rudimentHandCheck" | "transferFromPatternId" | "compactAnalysis" | "tempoMap"> & { summaryOnly: true; hits?: RatedHit[] };
export type TrainerPortableData = { rounds: TrainerPortableRound[]; routine?: TrainerPortableRoutine; cueSequences?: TrainerPortableCueSequence[]; coachFeedback?: TrainerPortableCoachFeedback[] };
export type AudioDynamicsCalibration = { noiseRms?: number; ghostRms?: number; accentRms?: number };
export type TrainerDeviceProfile = { latencyMs: number; latencyCalibrated?: boolean; latencySpreadMs?: number | null; latencyCalibratedAt?: string | null; midiMap: Record<number, TrainerVoice | null>; midiArticulations: Record<number, MidiArticulation | null>; midiVelocityRanges?: Record<number, { soft: number; hard: number }>; midiHands?: Record<number, "R" | "L" | null>; midiHandChannels?: { left: number | null; right: number | null }; audioTemplates: Partial<Record<Instrument, number[]>>; audioDynamics?: Partial<Record<Instrument, AudioDynamicsCalibration>> };
export type TrainerState = { version: 2; rounds: TrainerRound[]; latencyMs: number; midiMap: Record<number, TrainerVoice | null>; deviceProfiles: Record<string, TrainerDeviceProfile>; routine?: TrainerPortableRoutine; cueSequences?: TrainerPortableCueSequence[]; coachFeedback?: TrainerPortableCoachFeedback[] };
export const TRAINER_ROUND_HISTORY_LIMIT = 1000;
export const TRAINER_DETAILED_ROUND_LIMIT = 50;
type PersistedTrainerState = Omit<Partial<TrainerState>, "version"> & { version?: number };
export const TRAINER_KEY = "drum-hero:trainer:v1";
export const TRAINER_PREFERENCES_KEY = "drum-hero:trainer-preferences:v1";
export function trainerStorageKey(profileId = learnerProfileIdFromBrowser()): string { return learnerStorageKey(TRAINER_KEY, profileId); }
export function updateTrainerPreferredBpm(bpm: number) {
  if (typeof window === "undefined" || !Number.isFinite(bpm)) return;
  try {
    const raw = window.localStorage.getItem(TRAINER_PREFERENCES_KEY);
    const value: unknown = raw ? JSON.parse(raw) : {};
    if (value && typeof value === "object" && !Array.isArray(value)) {
      window.localStorage.setItem(TRAINER_PREFERENCES_KEY, JSON.stringify({ ...value, bpm: Math.min(200, Math.max(40, Math.round(bpm))) }));
    }
  } catch { /* Keep the existing Trainer preferences if storage is unavailable or malformed. */ }
}
export const DEFAULT_MIDI_MAP: Record<number, TrainerVoice> = {
  35: "kick", 36: "kick", 37: "snare", 38: "snare", 40: "snare", 42: "hihat", 44: "hihat", 46: "openhat",
  41: "tomLow", 43: "tomLow", 45: "tom", 47: "tom", 48: "tomHigh", 49: "crash", 50: "tomHigh", 51: "ride", 53: "ride", 54: "tambourine", 55: "crash", 56: "cowbell", 57: "crash", 59: "ride", 82: "shaker"
};
export const DEFAULT_MIDI_ARTICULATIONS: Record<number, MidiArticulation> = {
  37: "side-stick", 40: "rimshot", 42: "closed-hat", 44: "pedal-hat", 46: "open-hat", 49: "crash", 51: "ride", 53: "ride", 57: "crash", 59: "ride"
};
export const defaultTrainerState: TrainerState = { version: 2, rounds: [], latencyMs: 0, midiMap: DEFAULT_MIDI_MAP, deviceProfiles: {} };
const voices: TrainerVoice[] = [...TRAINER_VOICES];
const audioVoices: Instrument[] = ["kick", "snare", "hihat", "tom", "crash"];
function compactMetric(): TrainerCompactMetric { return { total: 0, onTime: 0, missed: 0, offsetSumMs: 0, offsetCount: 0 }; }
export function summarizeTrainerHits(pattern: Pick<PracticePattern, "subdivision"> | undefined, hits: RatedHit[]): TrainerCompactAnalysis {
  const byVoice: Partial<Record<TrainerVoice, TrainerCompactMetric>> = {};
  const spots = new Map<string, TrainerCompactMetric & { instrument: TrainerVoice; beat: number }>();
  const stepsPerBeat = pattern ? pattern.subdivision / 4 : 0;
  for (const hit of hits) {
    if (!voices.includes(hit.instrument) || hit.rating === "extra" || hit.transition === "landing") continue;
    const voiceMetric = byVoice[hit.instrument] ?? compactMetric();
    voiceMetric.total += 1;
    if (hit.rating === "great" || hit.rating === "good") voiceMetric.onTime += 1;
    if (hit.rating === "miss") voiceMetric.missed += 1;
    if (typeof hit.offsetMs === "number") { voiceMetric.offsetSumMs += hit.offsetMs; voiceMetric.offsetCount += 1; }
    byVoice[hit.instrument] = voiceMetric;
    if (Number.isInteger(hit.step) && Number.isFinite(stepsPerBeat) && stepsPerBeat > 0) {
      const beat = Math.floor(hit.step! / stepsPerBeat) + 1;
      const key = `${hit.instrument}:${beat}`;
      const metric = spots.get(key) ?? { instrument: hit.instrument, beat, ...compactMetric() };
      metric.total += 1;
      if (hit.rating === "great" || hit.rating === "good") metric.onTime += 1;
      if (hit.rating === "miss") metric.missed += 1;
      if (typeof hit.offsetMs === "number") { metric.offsetSumMs += hit.offsetMs; metric.offsetCount += 1; }
      spots.set(key, metric);
    }
  }
  return { version: 1, byVoice, byBeatVoice: [...spots.values()].slice(0, 320) };
}
function validateCompactAnalysis(value: unknown): value is TrainerCompactAnalysis {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const item = value as Partial<TrainerCompactAnalysis>;
  const validMetric = (metric: unknown) => Boolean(metric && typeof metric === "object" && Number.isInteger((metric as TrainerCompactMetric).total) && (metric as TrainerCompactMetric).total >= 0 && (metric as TrainerCompactMetric).total <= 100_000 && Number.isInteger((metric as TrainerCompactMetric).onTime) && (metric as TrainerCompactMetric).onTime >= 0 && (metric as TrainerCompactMetric).onTime <= (metric as TrainerCompactMetric).total && Number.isInteger((metric as TrainerCompactMetric).missed) && (metric as TrainerCompactMetric).missed >= 0 && (metric as TrainerCompactMetric).missed <= (metric as TrainerCompactMetric).total && Number.isFinite((metric as TrainerCompactMetric).offsetSumMs) && Math.abs((metric as TrainerCompactMetric).offsetSumMs) <= 100_000_000 && Number.isInteger((metric as TrainerCompactMetric).offsetCount) && (metric as TrainerCompactMetric).offsetCount >= 0 && (metric as TrainerCompactMetric).offsetCount <= (metric as TrainerCompactMetric).total);
  if (item.version !== 1 || !item.byVoice || typeof item.byVoice !== "object" || Array.isArray(item.byVoice) || Object.entries(item.byVoice).some(([voice, metric]) => !voices.includes(voice as Instrument) || !validMetric(metric)) || !Array.isArray(item.byBeatVoice) || item.byBeatVoice.length > 320) return false;
  return item.byBeatVoice.every(spot => spot && voices.includes(spot.instrument) && Number.isInteger(spot.beat) && spot.beat >= 1 && spot.beat <= 64 && validMetric(spot));
}
export function retainTrainerRoundHistory(rounds: TrainerRound[]): TrainerRound[] {
  return [...rounds].sort((left, right) => right.playedAt.localeCompare(left.playedAt))
    .slice(0, TRAINER_ROUND_HISTORY_LIMIT)
    .map((round, index) => {
      const compactAnalysis = round.compactAnalysis ?? (round.hits?.length ? summarizeTrainerHits(undefined, round.hits) : undefined);
      return index < TRAINER_DETAILED_ROUND_LIMIT ? { ...round, ...(compactAnalysis ? { compactAnalysis } : {}) } : { ...round, compactAnalysis, hits: undefined, summaryOnly: true };
    });
}
export function defaultTrainerDeviceProfile(state: TrainerState): TrainerDeviceProfile { return { latencyMs: state.latencyMs, latencyCalibrated: false, midiMap: { ...state.midiMap }, midiArticulations: { ...DEFAULT_MIDI_ARTICULATIONS }, midiVelocityRanges: {}, midiHands: {}, midiHandChannels: { left: null, right: null }, audioTemplates: {} }; }
export function getTrainerDeviceProfile(state: TrainerState, key: string): TrainerDeviceProfile { return state.deviceProfiles[key] ?? defaultTrainerDeviceProfile(state); }
const PORTABLE_ROUND_KEYS = new Set(["id", "patternId", "patternName", "bpm", "playedAt", "mode", "source", "ratings", "repetitions", "durationSeconds", "result", "meter", "focusedDrill", "feel", "limbFocus", "adaptation", "variationId", "backingChallenge", "notes", "tags", "voicePractice", "voiceFocus", "voiceLayerCount", "rudimentHandCheck", "transferFromPatternId", "compactAnalysis", "tempoMap", "summaryOnly", "hits"]);
export function portableTrainerRound(round: TrainerRound, includeTiming = false): TrainerPortableRound {
  const { id, patternId, patternName, bpm, playedAt, mode, source, ratings, repetitions, durationSeconds, result, meter, focusedDrill, feel, limbFocus, adaptation, variationId, backingChallenge, notes, tags, voicePractice, voiceFocus, voiceLayerCount, rudimentHandCheck, transferFromPatternId, compactAnalysis, tempoMap } = round;
  return { id, patternId, patternName, bpm, playedAt, mode, source, ratings, ...(repetitions === undefined ? {} : { repetitions }), ...(durationSeconds === undefined ? {} : { durationSeconds }), result, ...(meter ? { meter } : {}), ...(focusedDrill ? { focusedDrill } : {}), ...(feel ? { feel } : {}), ...(limbFocus ? { limbFocus } : {}), ...(adaptation ? { adaptation } : {}), ...(variationId ? { variationId } : {}), ...(backingChallenge ? { backingChallenge } : {}), ...(notes ? { notes } : {}), ...(tags ? { tags } : {}), ...(voicePractice ? { voicePractice } : {}), ...(voiceFocus ? { voiceFocus } : {}), ...(voiceLayerCount ? { voiceLayerCount } : {}), ...(rudimentHandCheck === undefined ? {} : { rudimentHandCheck }), ...(transferFromPatternId ? { transferFromPatternId } : {}), ...(compactAnalysis ? { compactAnalysis } : {}), ...(tempoMap ? { tempoMap: tempoMap.slice(0, 64) } : {}), ...(includeTiming && round.hits?.length ? { hits: round.hits.slice(0, 600) } : {}), summaryOnly: true };
}
export function trainerStateForCloud(state: TrainerState): TrainerState {
  return {
    version: 2,
    rounds: retainTrainerRoundHistory(state.rounds).map(round => portableTrainerRound(round)),
    latencyMs: 0,
    midiMap: { ...DEFAULT_MIDI_MAP },
    deviceProfiles: {},
    ...(state.routine ? { routine: state.routine } : {}),
    ...(state.cueSequences ? { cueSequences: state.cueSequences } : {}),
    ...(state.coachFeedback ? { coachFeedback: state.coachFeedback.slice(-100) } : {}),
  };
}
export function parseTrainerPortableRounds(value: unknown): TrainerPortableRound[] | null {
  if (!Array.isArray(value) || value.length > TRAINER_ROUND_HISTORY_LIMIT) return null;
  const ids = new Set<string>();
  for (const round of value) {
    if (!round || typeof round !== "object" || Array.isArray(round)) return null;
    const item = round as Record<string, unknown>;
    if (Object.keys(item).some(key => !PORTABLE_ROUND_KEYS.has(key)) || item.summaryOnly !== true || typeof item.id !== "string" || !item.id || item.id.length > 120 || ids.has(item.id) || (item.hits !== undefined && (!Array.isArray(item.hits) || item.hits.length > 600))) return null;
    ids.add(item.id);
  }
  const parsed = parseTrainerState(JSON.stringify({ version: 2, rounds: value, latencyMs: 0, midiMap: DEFAULT_MIDI_MAP, deviceProfiles: {} }));
  return parsed.rounds.length === value.length ? parsed.rounds.map((round, index) => portableTrainerRound(round, Array.isArray((value[index] as Record<string, unknown>).hits))) : null;
}
export function parseTrainerPortableRoutine(value: unknown): TrainerPortableRoutine | null {
  if (!value || typeof value !== "object") return null;
  const item = value as Partial<TrainerPortableRoutine>;
  if (typeof item.name !== "string" || !item.name.trim() || item.name.length > 50 || !Array.isArray(item.steps) || item.steps.length > 20 ||
      typeof item.gated !== "boolean" || ![70, 80, 85, 90, 95].includes(Number(item.accuracyTarget)) || ![25, 35, 50, 75].includes(Number(item.timingTarget))) return null;
  const steps = item.steps.filter(step => step && typeof step.patternId === "string" && step.patternId.length > 0 && step.patternId.length <= 200 &&
    Number.isInteger(step.bpm) && step.bpm >= 40 && step.bpm <= 220 && [4, 8, 10, 16].includes(step.repetitions) &&
    typeof step.fillPatternId === "string" && step.fillPatternId.length <= 200 && [1, 2, 4].includes(step.fillAfterBars));
  if (steps.length !== item.steps.length) return null;
  return { name: item.name.trim(), steps, gated: item.gated, accuracyTarget: item.accuracyTarget!, timingTarget: item.timingTarget! };
}
export function parseTrainerPortableCueSequences(value: unknown): TrainerPortableCueSequence[] | null {
  if (!Array.isArray(value) || value.length > 30) return null;
  const seen = new Set<string>();
  const result = value.flatMap((entry): TrainerPortableCueSequence[] => {
    if (!entry || typeof entry !== "object") return [];
    const item = entry as Record<string, unknown>;
    const sequence = normalizeTrainerCueSequence(item);
    if (typeof item.id !== "string" || !item.id || item.id.length > 100 || seen.has(item.id) || !sequence) return [];
    seen.add(item.id);
    return [{ id: item.id, ...sequence }];
  });
  return result.length === value.length ? result : null;
}
export function parseTrainerPortableCoachFeedback(value: unknown): TrainerPortableCoachFeedback[] | null {
  if (!Array.isArray(value) || value.length > 100) return null;
  const seen = new Set<string>();
  const result = value.flatMap((entry): TrainerPortableCoachFeedback[] => {
    if (!entry || typeof entry !== "object") return [];
    const item = entry as Partial<TrainerPortableCoachFeedback>;
    if (typeof item.id !== "string" || !item.id || item.id.length > 200 || seen.has(item.id) || typeof item.takeId !== "string" || !item.takeId || item.takeId.length > 200 ||
        typeof item.patternName !== "string" || !item.patternName || item.patternName.length > 200 || !Number.isInteger(item.bpm) || item.bpm! < 40 || item.bpm! > 220 ||
        typeof item.receivedAt !== "string" || !Number.isFinite(Date.parse(item.receivedAt)) || !Array.isArray(item.comments) || item.comments.length > 100) return [];
    const comments = item.comments.filter(comment => comment && typeof comment.id === "string" && !!comment.id && comment.id.length <= 100 && Number.isFinite(comment.timeMs) && comment.timeMs >= 0 && comment.timeMs <= 3_600_000 && typeof comment.note === "string" && !!comment.note.trim() && comment.note.length <= 600 && typeof comment.createdAt === "string" && Number.isFinite(Date.parse(comment.createdAt)) &&
      (comment.location === undefined || Boolean(comment.location && Number.isInteger(comment.location.bar) && comment.location.bar >= 1 && comment.location.bar <= 4096 && Number.isFinite(comment.location.beat) && comment.location.beat >= 1 && comment.location.beat <= 16 && (comment.location.step === undefined || Number.isInteger(comment.location.step) && comment.location.step >= 0 && comment.location.step <= 512) && (comment.location.voice === undefined || voices.includes(comment.location.voice)))));
    if (comments.length !== item.comments.length) return [];
    seen.add(item.id);
    return [{ id: item.id, takeId: item.takeId, patternName: item.patternName, bpm: item.bpm!, receivedAt: item.receivedAt, comments: comments.map(comment => ({ ...comment, ...(comment.location ? { location: { ...comment.location } } : {}) })) }];
  });
  return result.length === value.length ? result : null;
}
export function normalizeMidiPadVelocity(raw: number, range?: { soft: number; hard: number }) {
  const velocity = Math.max(1, Math.min(127, Math.round(raw)));
  if (!range || range.hard < range.soft + 4) return velocity;
  // Keep a calibrated soft stroke above the ghost-note threshold while preserving headroom.
  return Math.max(1, Math.min(127, Math.round(48 + (velocity - range.soft) * 64 / (range.hard - range.soft))));
}
export function parseTrainerState(raw: string | null): TrainerState {
  if (!raw) return { ...defaultTrainerState, midiMap: { ...DEFAULT_MIDI_MAP } };
  try {
    const value = JSON.parse(raw) as PersistedTrainerState;
    if ((value.version !== 1 && value.version !== 2) || !Array.isArray(value.rounds)) throw new Error("Invalid trainer state");
    const midiMap: Record<number, TrainerVoice | null> = { ...DEFAULT_MIDI_MAP };
    if (value.midiMap && typeof value.midiMap === "object") for (const [note, voice] of Object.entries(value.midiMap)) {
      if (/^\d+$/.test(note) && Number(note) <= 127 && (voice === null || voices.includes(voice))) midiMap[Number(note)] = voice;
    }
    const deviceProfiles: Record<string, TrainerDeviceProfile> = {};
    if (value.version === 2 && value.deviceProfiles && typeof value.deviceProfiles === "object") {
      for (const [key, profile] of Object.entries(value.deviceProfiles).slice(0, 32)) {
        if (!key || key.length > 200 || !profile || typeof profile !== "object") continue;
        const mapped: Record<number, TrainerVoice | null> = { ...DEFAULT_MIDI_MAP };
        for (const [note, voice] of Object.entries(profile.midiMap ?? {})) if (/^\d+$/.test(note) && Number(note) <= 127 && (voice === null || voices.includes(voice))) mapped[Number(note)] = voice;
        const articulations: Record<number, MidiArticulation | null> = { ...DEFAULT_MIDI_ARTICULATIONS };
        const validArticulations: MidiArticulation[] = ["closed-hat", "open-hat", "pedal-hat", "foot-splash", "ride", "crash", "rimshot", "side-stick"];
        for (const [note, articulation] of Object.entries(profile.midiArticulations ?? {})) if (/^\d+$/.test(note) && Number(note) <= 127 && (articulation === null || validArticulations.includes(articulation))) articulations[Number(note)] = articulation;
        const midiVelocityRanges: NonNullable<TrainerDeviceProfile["midiVelocityRanges"]> = {};
        for (const [note, range] of Object.entries(profile.midiVelocityRanges ?? {})) if (/^\d+$/.test(note) && Number(note) <= 127 && range && Number.isInteger(range.soft) && range.soft >= 1 && range.soft <= 127 && Number.isInteger(range.hard) && range.hard <= 127 && range.hard >= range.soft + 4) midiVelocityRanges[Number(note)] = { soft: range.soft, hard: range.hard };
        const midiHands: NonNullable<TrainerDeviceProfile["midiHands"]> = {};
        for (const [note, hand] of Object.entries(profile.midiHands ?? {})) if (/^\d+$/.test(note) && Number(note) <= 127 && (hand === null || hand === "R" || hand === "L")) midiHands[Number(note)] = hand;
        const rawHandChannels = profile.midiHandChannels;
        const midiHandChannels = rawHandChannels && typeof rawHandChannels === "object"
          ? { left: Number.isInteger(rawHandChannels.left) && rawHandChannels.left! >= 1 && rawHandChannels.left! <= 16 ? rawHandChannels.left! : null, right: Number.isInteger(rawHandChannels.right) && rawHandChannels.right! >= 1 && rawHandChannels.right! <= 16 ? rawHandChannels.right! : null }
          : { left: null, right: null };
        const audioTemplates: Partial<Record<Instrument, number[]>> = {};
        for (const voice of audioVoices) { const template = profile.audioTemplates?.[voice]; if (Array.isArray(template) && template.length === 5 && template.every((v: unknown) => typeof v === "number" && Number.isFinite(v))) audioTemplates[voice] = template.map((v: number) => Math.max(0, Math.min(1, v))); }
        const audioDynamics: Partial<Record<Instrument, AudioDynamicsCalibration>> = {};
        for (const voice of audioVoices) {
          const levels = profile.audioDynamics?.[voice];
          if (!levels || typeof levels !== "object") continue;
          const parsed = Object.fromEntries(["noiseRms", "ghostRms", "accentRms"].flatMap((key) => {
            const value = levels[key as keyof AudioDynamicsCalibration];
            return typeof value === "number" && Number.isFinite(value) && value > 0 && value <= 2 ? [[key, value]] : [];
          })) as AudioDynamicsCalibration;
          if (Object.keys(parsed).length) audioDynamics[voice] = parsed;
        }
        const latencySpreadMs = typeof profile.latencySpreadMs === "number" && Number.isFinite(profile.latencySpreadMs) && profile.latencySpreadMs >= 0 && profile.latencySpreadMs <= 240 ? profile.latencySpreadMs : null;
        deviceProfiles[key] = { latencyMs: Number.isFinite(profile.latencyMs) ? Math.max(-200, Math.min(200, Number(profile.latencyMs))) : 0, latencyCalibrated: profile.latencyCalibrated === true, latencySpreadMs, latencyCalibratedAt: typeof profile.latencyCalibratedAt === "string" && Number.isFinite(Date.parse(profile.latencyCalibratedAt)) ? profile.latencyCalibratedAt : null, midiMap: mapped, midiArticulations: articulations, midiVelocityRanges, midiHands, midiHandChannels, audioTemplates, audioDynamics };
      }
    }
    return { version: 2, rounds: retainTrainerRoundHistory(value.rounds.filter((round): round is TrainerRound => {
      if (!round || typeof round.id !== "string" || typeof round.patternId !== "string" ||
          typeof round.patternName !== "string" || typeof round.playedAt !== "string" || Number.isNaN(Date.parse(round.playedAt)) ||
          !Number.isFinite(round.bpm) || round.bpm < 40 || round.bpm > 200 ||
          (round.mode !== "self" && round.mode !== "scored") || !Array.isArray(round.ratings) || round.ratings.length > 16 ||
          (round.summaryOnly !== undefined && round.summaryOnly !== true) ||
          (round.compactAnalysis !== undefined && !validateCompactAnalysis(round.compactAnalysis)) ||
          (round.durationSeconds !== undefined && ![30, 60, 120].includes(round.durationSeconds)) ||
          (round.repetitions !== undefined && (round.durationSeconds ? !Number.isInteger(round.repetitions) || round.repetitions < 1 || round.repetitions > 2000 : round.summaryOnly ? !Number.isInteger(round.repetitions) || round.repetitions < 1 || round.repetitions > 2000 : ![4, 8, 10, 16].includes(round.repetitions))) ||
          (round.focusedDrill !== undefined && (!round.focusedDrill || !voices.includes(round.focusedDrill.instrument) || !Number.isInteger(round.focusedDrill.beat) || round.focusedDrill.beat < 1 || round.focusedDrill.beat > 64 || (round.focusedDrill.sourceRoundId !== undefined && (typeof round.focusedDrill.sourceRoundId !== "string" || round.focusedDrill.sourceRoundId.length > 100)) || (round.focusedDrill.sourcePatternId !== undefined && (typeof round.focusedDrill.sourcePatternId !== "string" || round.focusedDrill.sourcePatternId.length > 200)))) ||
          (round.uncertainDetections !== undefined && (!Number.isInteger(round.uncertainDetections) || round.uncertainDetections < 0 || round.uncertainDetections > 100000)) ||
          (round.inputClipped !== undefined && typeof round.inputClipped !== "boolean") ||
          (round.meter !== undefined && (typeof round.meter !== "string" || !/^(?:[1-9]|[12]\d|3[0-2])\/(?:2|4|8|16)$/.test(round.meter))) ||
          (round.tempoMap !== undefined && (!Array.isArray(round.tempoMap) || round.tempoMap.length < 1 || round.tempoMap.length > 64 || !round.tempoMap.every(value => Number.isInteger(value) && value >= 40 && value <= 220))) ||
          (round.inputProfile !== undefined && (typeof round.inputProfile !== "string" || round.inputProfile.length > 200)) ||
          (round.timingCorrectionMs !== undefined && (!Number.isFinite(round.timingCorrectionMs) || Math.abs(round.timingCorrectionMs) > 250)) ||
          (round.timingCalibrated !== undefined && typeof round.timingCalibrated !== "boolean") ||
          (round.targetVoice !== undefined && !audioVoices.includes(round.targetVoice)) ||
          (round.swingRatio !== undefined && (!Number.isFinite(round.swingRatio) || round.swingRatio < 0.5 || round.swingRatio > 0.75)) ||
          (round.pocketMs !== undefined && (!Number.isFinite(round.pocketMs) || round.pocketMs < 0 || round.pocketMs > 80)) ||
          (round.learningMode !== undefined && !['listen-copy-solo', 'build-limbs'].includes(round.learningMode)) ||
          (round.feel !== undefined && !["straight", "shuffle", "laid-back", "shuffle-laid-back"].includes(round.feel)) ||
          (round.limbFocus !== undefined && !["all", "hands", "feet"].includes(round.limbFocus)) ||
          (round.adaptation !== undefined && !["standard", "seated", "single-voice"].includes(round.adaptation)) ||
          (round.variationId !== undefined && (typeof round.variationId !== "string" || round.variationId.length > 80)) ||
          (round.backingChallenge !== undefined && !["rock", "funk", "shuffle"].includes(round.backingChallenge)) ||
          (round.notes !== undefined && (typeof round.notes !== "string" || round.notes.length > 500)) ||
          (round.tags !== undefined && (!Array.isArray(round.tags) || round.tags.length > 5 || !round.tags.every((tag) => ["warm-up", "focused", "teacher", "recording-review", "rough-session"].includes(tag)))) ||
          (round.voicePractice !== undefined && !["all", "single", "layers"].includes(round.voicePractice)) ||
          (round.voiceFocus !== undefined && !voices.includes(round.voiceFocus)) ||
          (round.voiceLayerCount !== undefined && (!Number.isInteger(round.voiceLayerCount) || round.voiceLayerCount < 1 || round.voiceLayerCount > 5)) ||
          (round.transferFromPatternId !== undefined && (typeof round.transferFromPatternId !== "string" || round.transferFromPatternId.length > 200 || round.transferFromPatternId === round.patternId)) ||
          (round.rudimentHandCheck !== undefined && typeof round.rudimentHandCheck !== "boolean") ||
          !round.ratings.every((rating: TrainerRating) => ["clean", "needsWork", "missed"].includes(rating)) ||
          (round.result !== null && (!round.result || !Number.isFinite(round.result.score) || !Number.isFinite(round.result.accuracy)))) return false;
      if (round.hits === undefined) return true;
      return Array.isArray(round.hits) && round.hits.length <= 32768 && round.hits.every((hit) =>
        Boolean(hit && voices.includes(hit.instrument) && ["great", "good", "miss", "extra"].includes(hit.rating) &&
          (hit.offsetMs === null || Number.isFinite(hit.offsetMs)) && (hit.velocity === undefined || (Number.isFinite(hit.velocity) && hit.velocity >= 0 && hit.velocity <= 127)) &&
          (hit.velocityTarget === undefined || (Number.isFinite(hit.velocityTarget) && hit.velocityTarget >= 0 && hit.velocityTarget <= 127)) &&
          (hit.accentTarget === undefined || typeof hit.accentTarget === "boolean") &&
          (hit.articulation === undefined || ["flam", "drag", "buzz"].includes(hit.articulation)) &&
          (hit.grace === undefined || hit.grace === true) &&
          (hit.tuplet === undefined || Boolean(hit.tuplet && Number.isInteger(hit.tuplet.actualNotes) && hit.tuplet.actualNotes >= 2 && hit.tuplet.actualNotes <= 32 && Number.isInteger(hit.tuplet.normalNotes) && hit.tuplet.normalNotes >= 1 && hit.tuplet.normalNotes <= 32 && hit.tuplet.actualNotes !== hit.tuplet.normalNotes)) &&
          (hit.articulationSpacingMs === undefined || (Number.isFinite(hit.articulationSpacingMs) && hit.articulationSpacingMs >= 5 && hit.articulationSpacingMs <= 100)) &&
          (hit.transition === undefined || hit.transition === "landing") &&
          (hit.feelZone === undefined || ["straight", "offbeat", "backbeat", "fill"].includes(hit.feelZone)) &&
          (hit.midiArticulation === undefined || ["closed-hat", "open-hat", "pedal-hat", "foot-splash", "ride", "crash", "rimshot", "side-stick"].includes(hit.midiArticulation)) &&
          (hit.midiArticulationTarget === undefined || ["closed-hat", "open-hat", "pedal-hat", "foot-splash", "ride", "crash", "rimshot", "side-stick"].includes(hit.midiArticulationTarget)) &&
          (hit.sustainMs === undefined || (Number.isFinite(hit.sustainMs) && hit.sustainMs >= 0 && hit.sustainMs <= 180)) &&
          (hit.handTarget === undefined || hit.handTarget === "R" || hit.handTarget === "L") &&
          (hit.handPlayed === undefined || hit.handPlayed === "R" || hit.handPlayed === "L") &&
          (hit.atMs === undefined || (Number.isFinite(hit.atMs) && hit.atMs >= -1000 && hit.atMs <= 3600000)) &&
          (hit.step === undefined || (Number.isInteger(hit.step) && hit.step >= 0 && hit.step <= 4096)) &&
          (hit.repetition === undefined || (Number.isInteger(hit.repetition) && hit.repetition >= 0 && hit.repetition < (round.durationSeconds ? 2000 : 16)))));
    })),
      latencyMs: Number.isFinite(value.latencyMs) ? Math.max(-200, Math.min(200, Number(value.latencyMs))) : 0, midiMap, deviceProfiles,
      ...(parseTrainerPortableRoutine(value.routine) ? { routine: parseTrainerPortableRoutine(value.routine)! } : {}),
      ...(parseTrainerPortableCueSequences(value.cueSequences) ? { cueSequences: parseTrainerPortableCueSequences(value.cueSequences)! } : {}),
      ...(parseTrainerPortableCoachFeedback(value.coachFeedback) ? { coachFeedback: parseTrainerPortableCoachFeedback(value.coachFeedback)! } : {}) };
  } catch { return { ...defaultTrainerState, midiMap: { ...DEFAULT_MIDI_MAP }, deviceProfiles: {} }; }
}
export function trainerMeasuresForPattern(pattern: PracticePattern, bpm: number): TrainerMeasureMap[] {
  if (pattern.trainerMeasures?.length) {
    const scale = bpm / Math.max(40, pattern.defaultBpm);
    return pattern.trainerMeasures.map(measure => ({
      ...measure,
      bpm: Math.max(40, Math.min(220, Math.round(measure.bpm * scale))),
    }));
  }
  const meterText = "meter" in pattern && typeof pattern.meter === "string" ? pattern.meter : "4/4";
  const barCount = Number(meterText.match(/^(\d+)\s+bars?\b/i)?.[1] ?? 0);
  const signature = meterText.match(/(\d+)\s*\/\s*(\d+)/);
  const numerator = Number(signature?.[1] ?? 4), denominator = Number(signature?.[2] ?? 4);
  const quarterBeatsPerBar = numerator * 4 / denominator;
  const bars = barCount || Math.max(1, Math.ceil(pattern.beats / quarterBeatsPerBar));
  const totalSteps = Math.max(1, Math.round(pattern.beats * pattern.subdivision / 4));
  const result: TrainerMeasureMap[] = [];
  let startStep = 0;
  for (let index = 0; index < bars && startStep < totalSteps; index += 1) {
    const idealEnd = index === bars - 1 ? totalSteps : Math.round((index + 1) * quarterBeatsPerBar * pattern.subdivision / 4);
    const endStep = Math.min(totalSteps, Math.max(startStep + 1, idealEnd));
    result.push({ startStep, stepCount: endStep - startStep, meter: `${numerator}/${denominator}`, bpm });
    startStep = endStep;
  }
  if (!result.length) result.push({ startStep: 0, stepCount: totalSteps, meter: "4/4", bpm });
  return result;
}
export function trainerPatternWithTempoRamp(pattern: PracticePattern, startBpm: number, endBpm: number): PracticePattern {
  const measures = trainerMeasuresForPattern(pattern, startBpm);
  const start = Math.max(40, Math.min(220, Math.round(startBpm)));
  const end = Math.max(40, Math.min(220, Math.round(endBpm)));
  return {
    ...pattern,
    defaultBpm: start,
    trainerMeasures: measures.map((measure, index) => ({
      ...measure,
      bpm: measures.length < 2 ? start : Math.round(start + (end - start) * index / (measures.length - 1)),
    })),
  };
}
export function trainerPatternForTempoMap(pattern: PracticePattern, bpm: number, tempoMap?: number[]): PracticePattern {
  const measures = trainerMeasuresForPattern(pattern, bpm);
  if (!tempoMap?.length || tempoMap.length !== measures.length || !tempoMap.every(value => Number.isFinite(value))) return pattern;
  return {
    ...pattern,
    defaultBpm: bpm,
    trainerMeasures: measures.map((measure, index) => ({
      ...measure,
      bpm: Math.max(40, Math.min(220, Math.round(tempoMap[index]!))),
    })),
  };
}
export function trainerHistoryNotationFeedback(rounds: TrainerRound[], pattern: PracticePattern, maxRounds = 12) {
  const recent = rounds
    .filter(round => round.patternId === pattern.id && round.mode === "scored" && !!round.result && !!round.hits?.length && !round.inputClipped && !round.uncertainDetections)
    .slice(0, Math.max(2, Math.min(20, maxRounds)));
  const spots = new Map<string, { instrument: TrainerVoice; step: number; rounds: Set<string>; matched: number; missed: number; extras: number; offsetSum: number; offsetCount: number }>();
  for (const round of recent) {
    const roundPattern = trainerPatternForTempoMap(pattern, round.bpm, round.tempoMap);
    const duration = Math.max(1, roundDurationMs(roundPattern, round.bpm));
    for (const hit of round.hits ?? []) {
      if (hit.transition === "landing") continue;
      let step = hit.step;
      if (!Number.isInteger(step) && hit.rating === "extra" && typeof hit.atMs === "number") {
        const elapsed = ((hit.atMs % duration) + duration) % duration;
        const lower = trainerStepAtElapsedMs(roundPattern, round.bpm, elapsed);
        const before = trainerStepStartMs(roundPattern, round.bpm, lower);
        const after = trainerStepStartMs(roundPattern, round.bpm, Math.min(Math.round(pattern.beats * pattern.subdivision / 4), lower + 1));
        step = elapsed - before > after - elapsed ? Math.min(Math.round(pattern.beats * pattern.subdivision / 4) - 1, lower + 1) : lower;
      }
      if (!Number.isInteger(step) || step! < 0 || step! >= Math.round(pattern.beats * pattern.subdivision / 4)) continue;
      const key = hit.instrument + ":" + step;
      const spot = spots.get(key) ?? { instrument: hit.instrument, step: step!, rounds: new Set<string>(), matched: 0, missed: 0, extras: 0, offsetSum: 0, offsetCount: 0 };
      spot.rounds.add(round.id);
      if (hit.rating === "miss") spot.missed += 1;
      else if (hit.rating === "extra") spot.extras += 1;
      else {
        spot.matched += 1;
        if (typeof hit.offsetMs === "number") { spot.offsetSum += hit.offsetMs; spot.offsetCount += 1; }
      }
      spots.set(key, spot);
    }
  }
  const feedback = [...spots.values()].filter(spot => spot.rounds.size >= 2).map(spot => {
    const attempts = spot.matched + spot.missed;
    const averageOffset = spot.offsetCount ? spot.offsetSum / spot.offsetCount : 0;
    const review = attempts && spot.missed / attempts >= 0.25 ? "missed" as const
      : spot.extras >= spot.rounds.size * 0.25 ? "violation" as const
        : averageOffset <= -45 ? "early" as const
          : averageOffset >= 45 ? "late" as const : "matched" as const;
    return { instrument: spot.instrument, step: spot.step, review, count: spot.rounds.size };
  });
  return { feedback, roundCount: recent.length };
}
export function trainerStepStartMs(pattern: PracticePattern, bpm: number, step: number) {
  const totalSteps = Math.max(1, Math.round(pattern.beats * pattern.subdivision / 4));
  const target = Math.max(0, Math.min(totalSteps, step));
  const measures = trainerMeasuresForPattern(pattern, bpm);
  let elapsed = 0;
  for (const measure of measures) {
    const endStep = measure.startStep + measure.stepCount;
    const stepMs = 60_000 / Math.max(40, measure.bpm) * 4 / pattern.subdivision;
    if (target <= measure.startStep) return elapsed;
    const consumed = Math.min(target, endStep) - measure.startStep;
    elapsed += Math.max(0, consumed) * stepMs;
    if (target < endStep) return elapsed;
  }
  return elapsed;
}
export function trainerStepAtElapsedMs(pattern: PracticePattern, bpm: number, elapsedMs: number) {
  const measures = trainerMeasuresForPattern(pattern, bpm);
  let elapsed = Math.max(0, elapsedMs);
  for (const measure of measures) {
    const stepMs = 60_000 / Math.max(40, measure.bpm) * 4 / pattern.subdivision;
    const measureMs = measure.stepCount * stepMs;
    if (elapsed < measureMs) return Math.min(measure.startStep + measure.stepCount - 1, measure.startStep + Math.floor(elapsed / stepMs));
    elapsed -= measureMs;
  }
  const totalSteps = Math.max(1, Math.round(pattern.beats * pattern.subdivision / 4));
  return totalSteps - 1;
}
export function roundDurationMs(pattern: PracticePattern, bpm: number) {
  const totalSteps = Math.max(1, Math.round(pattern.beats * pattern.subdivision / 4));
  return trainerStepStartMs(pattern, bpm, totalSteps);
}
export function articulationGraceSpacingMs(articulation: PatternHit["articulation"], bpm: number) {
  const quarterMs = 60000 / Math.max(40, bpm);
  if (articulation === "flam") return Math.round(Math.max(18, Math.min(55, quarterMs * 0.14)));
  if (articulation === "drag") return Math.round(Math.max(14, Math.min(42, quarterMs * 0.1)));
  return 0;
}
export function expectedRoundHits(pattern: PracticePattern, bpm: number, startAt: number, repetitions = 10, feel: TrainerFeel = "straight", options: { swingRatio?: number; pocketMs?: number } = {}) {
  const duration = roundDurationMs(pattern, bpm);
  const stepsPerBeat = pattern.subdivision / 4;
  const measures = trainerMeasuresForPattern(pattern, bpm);
  const events = pattern.hits.flatMap((hit) => {
    const measure = measures.find(item => hit.step >= item.startStep && hit.step < item.startStep + item.stepCount);
    const measureBpm = measure?.bpm ?? bpm;
    const stepMs = 60_000 / Math.max(40, measureBpm) * 4 / pattern.subdivision;
    const beatPosition = hit.step % stepsPerBeat;
    const swingOffset = (feel === "shuffle" || feel === "shuffle-laid-back")
      ? pattern.subdivision === 8 && beatPosition === 1 ? stepMs * 2 * ((options.swingRatio ?? 2 / 3) - 0.5)
        : pattern.subdivision === 16 && beatPosition === 2 ? stepMs * 4 * ((options.swingRatio ?? 2 / 3) - 0.5) : 0
      : 0;
    const pocketOffset = (feel === "laid-back" || feel === "shuffle-laid-back") && hit.instrument === "snare"
      ? Math.max(0, Math.min(80, options.pocketMs ?? 35)) : 0;
    const baseAt = trainerStepStartMs(pattern, bpm, hit.step) + swingOffset + pocketOffset;
    const graceSpacing = articulationGraceSpacingMs(hit.articulation ?? (hit.grace ? "flam" : undefined), measureBpm);
    const offsets = hit.grace ? [-graceSpacing]
      : hit.articulation === "flam" ? [-graceSpacing, 0]
      : hit.articulation === "drag" ? [-2 * graceSpacing, -graceSpacing, 0]
        : [0];
    return offsets.map((offset) => ({ atOffset: baseAt + offset, hit, measureBpm }));
  });
  return Array.from({ length: repetitions }, (_, repetition) => events.map(({ atOffset, hit, measureBpm }) =>
    ({ at: startAt + repetition * duration + atOffset, instrument: hit.instrument, accent: Boolean(hit.accent), sticking: hit.sticking, velocityTarget: hit.velocityTarget, articulation: hit.articulation, midiArticulationTarget: hit.midiArticulationTarget, articulationSpacingMs: hit.articulation || hit.grace ? articulationGraceSpacingMs(hit.articulation ?? "flam", measureBpm) : undefined, matched: false, step: hit.step, repetition }))).flat();
}
export function scoreTrainerHit(now: number, expected: Array<{ at: number; instrument: TrainerVoice; accent?: boolean; sticking?: PatternHit["sticking"]; velocityTarget?: number; articulation?: PatternHit["articulation"]; midiArticulationTarget?: PatternHit["midiArticulationTarget"]; articulationSpacingMs?: number; transition?: RatedHit["transition"]; feelZone?: RatedHit["feelZone"]; matched: boolean; step?: number; repetition?: number }>, instrument: TrainerVoice, latencyMs = 0, midiArticulation?: MidiArticulation, enforceMidiArticulation = false): RatedHit {
  const closest = findClosestExpected(now - latencyMs, expected, instrument, hit => {
    const target = hit.midiArticulationTarget;
    return !enforceMidiArticulation || !target || target === midiArticulation;
  });
  if (closest.index < 0 || Math.abs(closest.offset) > 100) return { instrument, rating: "extra", offsetMs: null };
  expected[closest.index].matched = true;
  return { instrument, rating: classifyOffset(closest.offset), offsetMs: Math.round(closest.offset), accentTarget: Boolean(expected[closest.index].accent), handTarget: expected[closest.index].sticking, velocityTarget: expected[closest.index].velocityTarget, articulation: expected[closest.index].articulation, midiArticulationTarget: expected[closest.index].midiArticulationTarget, articulationSpacingMs: expected[closest.index].articulationSpacingMs, transition: expected[closest.index].transition, feelZone: expected[closest.index].feelZone, step: expected[closest.index].step, repetition: expected[closest.index].repetition };
}
export function summarizeTrainerRound(pattern: PracticePattern, bpm: number, mode: TrainerMode, source: TrainerRound["source"], ratings: TrainerRating[], hits: RatedHit[], repetitions = 10): TrainerRound {
  const playedAt = new Date().toISOString();
  return { id: `${pattern.id}-${playedAt}`, patternId: pattern.id, patternName: pattern.name, bpm, playedAt, mode, source, repetitions,
    ratings: ratings.slice(0, repetitions), result: mode === "scored" ? summarizeHits(hits, pattern.id, pattern.name, bpm, playedAt) : null,
    hits: mode === "scored" ? hits.slice() : undefined,
    ...(mode === "scored" ? { compactAnalysis: summarizeTrainerHits(pattern, hits) } : {}) };
}

export function midiNoteFromMessage(data: Uint8Array | number[]): number | null {
  const [status, note, velocity] = data;
  return status !== undefined && (status & 0xf0) === 0x90 && velocity > 0 && note >= 0 && note <= 127 ? note : null;
}
export function midiVelocityFromMessage(data: Uint8Array | number[]): number | null { return midiNoteFromMessage(data) === null ? null : data[2] ?? null; }
