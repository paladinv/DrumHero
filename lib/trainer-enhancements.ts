import { TRAINER_VOICES, type Groove, type MidiArticulation, type PracticePattern, type TrainerVoice } from "./types";
import { parseCustomGrooves } from "./custom-grooves";
import type { TrainerFeel, TrainerLimbFocus } from "./trainer";
import { DEFAULT_DRUM_EFFECTS, DEFAULT_TRAINER_VOICE_LEVELS, trainerVoiceTakeCount, type DrumEffectsSettings, type TrainerClickSound, type TrainerKitPresetId, type TrainerVoiceLevels, type TrainerVoiceSoundOverrides } from "./audio";
import type { TrainerCueDensity, TrainerCueLead, TrainerCueMode } from "./trainer-cues";
import { normalizeTrainerCueSequence, type TrainerCueSequence } from "./trainer-cue-sequences";

export type TrainerRoutineStep = {
  patternId: string;
  bpm: number;
  repetitions: 4 | 8 | 10 | 16;
  fillPatternId: string;
  fillAfterBars: 1 | 2 | 4;
};
export type TrainerRoutine = { name: string; steps: TrainerRoutineStep[]; gated: boolean; accuracyTarget: 70 | 80 | 85 | 90 | 95; timingTarget: 25 | 35 | 50 | 75 };

export function parseSavedTrainerRoutine(raw: string | null): TrainerRoutine | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<TrainerRoutine>;
    const valid = typeof value.name === "string" && value.name.trim().length > 0 && value.name.length <= 50 &&
      Array.isArray(value.steps) && value.steps.length <= 20 && value.steps.every((step) => Boolean(step &&
        typeof step.patternId === "string" && step.patternId.length > 0 && step.patternId.length <= 200 &&
        Number.isInteger(step.bpm) && step.bpm >= 40 && step.bpm <= 220 && repetitions.includes(Number(step.repetitions)) &&
        typeof step.fillPatternId === "string" && step.fillPatternId.length <= 200 && [1, 2, 4].includes(Number(step.fillAfterBars)))) &&
      typeof value.gated === "boolean" && [70, 80, 85, 90, 95].includes(Number(value.accuracyTarget)) &&
      [25, 35, 50, 75].includes(Number(value.timingTarget));
    if (!valid) return null;
    return {
      name: value.name!.trim(),
      steps: value.steps!.map((step) => ({ ...step })),
      gated: value.gated!,
      accuracyTarget: value.accuracyTarget as TrainerRoutine["accuracyTarget"],
      timingTarget: value.timingTarget as TrainerRoutine["timingTarget"]
    };
  } catch {
    return null;
  }
}

export type TrainerSetupTransfer = {
  version: 1;
  patternId: string;
  bpm: number;
  repetitions: 4 | 8 | 10 | 16;
  countInBeats: 1 | 2 | 4;
  trainerMode: "self" | "scored";
  source: "keyboard" | "touch" | "midi" | "audio-timing" | "audio-voices";
  audioVoice: "kick" | "snare" | "hihat" | "tom" | "crash";
  tempoBuild: boolean;
  tempoRampEnabled?: boolean;
  tempoRampTargetBpm?: number;
  tempoLadder: boolean;
  tempoStep: 2 | 5 | 10;
  tempoTarget: 70 | 80 | 90 | 95;
  tempoFailure: "repeat" | "lower";
  pathAccuracyTarget: 70 | 80 | 85 | 90 | 95;
  pathTimingTarget: 25 | 35 | 50 | 75;
  loopEnabled: boolean;
  loopStartBeat: number;
  loopEndBeat: number;
  fillPractice: boolean;
  fillPatternId: string;
  fillAfterBars: 1 | 2 | 4;
  handPattern: "alternating" | "paradiddle" | "double-strokes";
  leadHand: "R" | "L";
  spokenCount: "off" | "beats" | "subdivisions";
  dynamicsPractice: boolean;
  practicePathId: string;
  customPatterns?: Groove[];
  feel: TrainerFeel;
  clickMode: "all" | "backbeat" | "subdivisions" | "sparse-bars" | "progressive-silence";
  limbFocus: TrainerLimbFocus;
  customRoutine?: TrainerRoutine;
  swingRatio?: number; pocketMs?: number; learningMode?: 'normal' | 'listen-copy-solo' | 'build-limbs'; phraseBars?: 0 | 4 | 8 | 16; variationId?: string;
  dynamicsExercise?: "contrast" | "crescendo" | "evenness";
  cueMode: TrainerCueMode;
  cueVoice?: TrainerVoice;
  cueSequence?: TrainerCueSequence;
  cueBeat: number;
  cueEveryBars?: TrainerCueDensity;
  cueLeadBeats?: TrainerCueLead;
  cueAdaptive?: boolean;
  trainerDrumLevel: number;
  trainerClickLevel: number;
  clickSound: TrainerClickSound;
  trainerKit: TrainerKitPresetId;
  trainerVoiceLevels: TrainerVoiceLevels;
  trainerVoiceMix?: TrainerVoiceSoundOverrides;
  trainerEffects?: DrumEffectsSettings;
  tempoLadderAdaptive?: boolean;
  hapticCues?: boolean;
  midiMap?: Record<number, TrainerVoice | null>;
  midiArticulations?: Record<number, MidiArticulation | null>;
  midiVelocityRanges?: Record<number, { soft: number; hard: number }>;
  midiHands?: Record<number, "R" | "L" | null>;
  midiHandChannels?: { left: number | null; right: number | null };
};

const repetitions = [4, 8, 10, 16];
const countIns = [1, 2, 4];
const sources = ["keyboard", "touch", "midi", "audio-timing", "audio-voices"];
const voices: readonly string[] = TRAINER_VOICES;
const audioVoices: readonly string[] = ["kick", "snare", "hihat", "tom", "crash"];
const midiArticulations: MidiArticulation[] = ["closed-hat", "open-hat", "pedal-hat", "foot-splash", "ride", "crash", "rimshot", "side-stick"];

function parseMidiTransferMap(value: unknown, allowed: readonly string[]) {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const parsed: Record<number, string | null> = {};
  for (const [note, target] of Object.entries(value)) {
    if (!/^\d+$/.test(note) || Number(note) > 127 || (target !== null && (typeof target !== "string" || !allowed.includes(target)))) return null;
    parsed[Number(note)] = target as string | null;
  }
  return parsed;
}

function parseMidiVelocityRanges(value: unknown) {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const parsed: Record<number, { soft: number; hard: number }> = {};
  for (const [note, range] of Object.entries(value)) {
    if (!/^\d+$/.test(note) || Number(note) > 127 || !range || typeof range !== "object" || !Number.isInteger((range as { soft?: unknown }).soft) || !Number.isInteger((range as { hard?: unknown }).hard)) return null;
    const { soft, hard } = range as { soft: number; hard: number };
    if (soft < 1 || hard > 127 || hard < soft + 4) return null;
    parsed[Number(note)] = { soft, hard };
  }
  return parsed;
}

function parseMidiHandChannels(value: unknown) {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const channels = value as { left?: unknown; right?: unknown };
  const valid = (channel: unknown) => channel === null || Number.isInteger(channel) && Number(channel) >= 1 && Number(channel) <= 16;
  if (!valid(channels.left) || !valid(channels.right) || channels.left !== null && channels.left === channels.right) return null;
  return { left: channels.left as number | null, right: channels.right as number | null };
}

function parseTrainerVoiceLevels(value: unknown): TrainerVoiceLevels | null {
  if (value === undefined) return { ...DEFAULT_TRAINER_VOICE_LEVELS };
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const parsed = { ...DEFAULT_TRAINER_VOICE_LEVELS };
  for (const voice of voices) {
    const level = (value as Record<string, unknown>)[voice];
    if (level === undefined) continue;
    if (!Number.isFinite(level) || Number(level) < 0 || Number(level) > 100) return null;
    parsed[voice as TrainerVoice] = Number(level);
  }
  if (Object.keys(value).some(key => !voices.includes(key))) return null;
  return parsed;
}

function parseTrainerVoiceMix(value: unknown): TrainerVoiceSoundOverrides | null {
  if (value === undefined) return {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const parsed: TrainerVoiceSoundOverrides = {};
  for (const [key, sound] of Object.entries(value)) {
    const voice = key as TrainerVoice;
    if (!TRAINER_VOICES.includes(voice) || !sound || typeof sound !== "object") return null;
    const item = sound as TrainerVoiceSoundOverrides[TrainerVoice];
    if (!item || !Number.isInteger(item.sampleIndex) || item.sampleIndex < -1 || item.sampleIndex >= trainerVoiceTakeCount(voice) || !Number.isFinite(item.pan) || item.pan < -100 || item.pan > 100 || !Number.isFinite(item.pitch) || item.pitch < -12 || item.pitch > 12 || !Number.isFinite(item.decay) || item.decay < 0.25 || item.decay > 1) return null;
    parsed[voice] = { ...item };
  }
  return parsed;
}

function parseTrainerEffects(value: unknown): DrumEffectsSettings | null {
  if (value === undefined) return { ...DEFAULT_DRUM_EFFECTS };
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const item = value as Partial<DrumEffectsSettings>;
  if (!Number.isFinite(item.room) || item.room! < 0 || item.room! > 100 || !Number.isFinite(item.compression) || item.compression! < 0 || item.compression! > 100 || !Number.isFinite(item.low) || item.low! < -12 || item.low! > 12 || !Number.isFinite(item.high) || item.high! < -12 || item.high! > 12) return null;
  return { room: item.room!, low: item.low!, high: item.high!, compression: item.compression! };
}

export function createTrainerLoopPattern(pattern: PracticePattern, startBeat: number, endBeat: number): PracticePattern {
  const stepsPerBeat = pattern.subdivision / 4;
  const totalSteps = Math.round(pattern.beats * stepsPerBeat);
  const safeStartBeat = Math.max(1, Math.min(pattern.beats, startBeat));
  const safeEndBeat = Math.max(safeStartBeat, Math.min(pattern.beats, endBeat));
  const startStep = Math.max(0, Math.min(totalSteps - 1, Math.round((safeStartBeat - 1) * stepsPerBeat)));
  const endStep = Math.max(startStep + 1, Math.min(totalSteps, Math.round(safeEndBeat * stepsPerBeat)));
  const beats = (endStep - startStep) / stepsPerBeat;
  const rangeLabel = `${formatBeat(safeStartBeat)}–${formatBeat(safeEndBeat)}`;
  const originalMeter = "meter" in pattern && typeof pattern.meter === "string" ? pattern.meter : "";
  const originalBarCount = Math.max(1, Number(originalMeter.match(/^(\d+)\s+bars?\b/i)?.[1] ?? 1));
  const beatsPerBar = pattern.beats / originalBarCount;
  const selectedBarCount = beats / beatsPerBar;
  const meterSuffix = originalMeter.replace(/^\d+\s+bars?\s*·\s*/i, "");
  const loopMeter = Number.isInteger(selectedBarCount) && selectedBarCount > 0
    ? `${selectedBarCount} ${selectedBarCount === 1 ? "bar" : "bars"}${meterSuffix ? ` · ${meterSuffix}` : ""}`
    : `${rangeLabel} beat loop`;
  const trainerFillStepRanges = (pattern.trainerFillStepRanges ?? []).flatMap(([start, end]) => {
    const clippedStart = Math.max(startStep, start), clippedEnd = Math.min(endStep, end);
    return clippedEnd > clippedStart ? [[clippedStart - startStep, clippedEnd - startStep] as [number, number]] : [];
  });
  return {
    ...pattern,
    ...(originalMeter ? { meter: loopMeter } : {}),
    id: `loop:${encodeURIComponent(pattern.id)}:${startStep}-${endStep}`,
    name: `${pattern.name} · beats ${rangeLabel}`.slice(0, 100),
    description: `Loop beats ${rangeLabel} of ${pattern.name}.`,
    beats,
    hits: pattern.hits
      .filter((hit) => hit.step >= startStep && hit.step < endStep)
      .map((hit) => ({ ...hit, step: hit.step - startStep })),
    trainerFillStepRanges
  };
}

export function createTrainerSetupTransfer(settings: TrainerSetupTransfer): string {
  return JSON.stringify({ application: "Drum Hero", type: "trainer-setup", ...settings }, null, 2);
}

export function parseTrainerSetupTransfer(raw: string, validPatternIds: Set<string>): TrainerSetupTransfer {
  const value = JSON.parse(raw) as Partial<TrainerSetupTransfer> & { application?: unknown; type?: unknown };
  const normalized = {
    ...value,
    tempoTarget: value.tempoTarget ?? 90,
    tempoFailure: value.tempoFailure ?? "repeat",
    pathAccuracyTarget: value.pathAccuracyTarget ?? 85,
    pathTimingTarget: value.pathTimingTarget ?? 35,
    cueMode: value.cueMode ?? "off",
    cueVoice: value.cueVoice ?? "hihat",
    cueSequence: normalizeTrainerCueSequence(value.cueSequence ?? { name: "My cue sequence", cues: [{ beat: 1, action: "crash" }] }) ?? { name: "My cue sequence", cues: [{ beat: 1, action: "crash" }] },
    cueBeat: value.cueBeat ?? 1,
    cueEveryBars: value.cueEveryBars ?? 1,
    cueLeadBeats: value.cueLeadBeats ?? 1,
    cueAdaptive: value.cueAdaptive ?? false,
    trainerDrumLevel: value.trainerDrumLevel ?? 100,
    trainerClickLevel: value.trainerClickLevel ?? 100,
    clickSound: value.clickSound ?? "hat",
    trainerKit: value.trainerKit ?? "studio",
    trainerVoiceLevels: parseTrainerVoiceLevels(value.trainerVoiceLevels) ?? { ...DEFAULT_TRAINER_VOICE_LEVELS },
    trainerVoiceMix: value.trainerVoiceMix ?? {},
    trainerEffects: value.trainerEffects ?? { ...DEFAULT_DRUM_EFFECTS },
    tempoLadderAdaptive: value.tempoLadderAdaptive ?? false,
    tempoRampEnabled: value.tempoRampEnabled ?? false,
    tempoRampTargetBpm: value.tempoRampTargetBpm ?? value.bpm,
    hapticCues: value.hapticCues ?? false,
  };
  const rawCustomPatterns = Array.isArray(normalized.customPatterns) ? normalized.customPatterns : [];
  const midiMap = parseMidiTransferMap(value.midiMap, voices);
  const midiArticulationMap = parseMidiTransferMap(value.midiArticulations, midiArticulations);
  const midiVelocityRanges = parseMidiVelocityRanges(value.midiVelocityRanges);
  const midiHands = parseMidiTransferMap(value.midiHands, ["R", "L"]);
  const midiHandChannels = parseMidiHandChannels(value.midiHandChannels);
  const trainerVoiceLevels = parseTrainerVoiceLevels(value.trainerVoiceLevels);
  const trainerVoiceMix = parseTrainerVoiceMix(value.trainerVoiceMix);
  const trainerEffects = parseTrainerEffects(value.trainerEffects);
  const customPatterns = parseCustomGrooves(JSON.stringify(rawCustomPatterns));
  const validIds = new Set([...validPatternIds, ...customPatterns.map((pattern) => pattern.id)]);
  const routineValue = normalized.customRoutine;
  const cueSequenceValid = value.cueSequence === undefined || Boolean(normalizeTrainerCueSequence(value.cueSequence));
  const routineValid = routineValue === undefined || Boolean(routineValue && typeof routineValue.name === "string" && routineValue.name.trim().length > 0 && routineValue.name.length <= 50 &&
    Array.isArray(routineValue.steps) && routineValue.steps.length <= 20 && typeof routineValue.gated === "boolean" &&
    [70, 80, 85, 90, 95].includes(Number(routineValue.accuracyTarget)) && [25, 35, 50, 75].includes(Number(routineValue.timingTarget)) &&
    routineValue.steps.every((step) => Boolean(step && typeof step.patternId === "string" && validIds.has(step.patternId) &&
      Number.isFinite(step.bpm) && step.bpm >= 40 && step.bpm <= 220 && repetitions.includes(Number(step.repetitions)) &&
      typeof step.fillPatternId === "string" && (!step.fillPatternId || validIds.has(step.fillPatternId)) && [1, 2, 4].includes(Number(step.fillAfterBars)))));
  const definitionsValid = rawCustomPatterns.length <= 100 && customPatterns.length === rawCustomPatterns.length;
  const valid = value.application === "Drum Hero" && value.type === "trainer-setup" && value.version === 1 &&
    definitionsValid && routineValid && typeof value.patternId === "string" && validIds.has(value.patternId) &&
    Number.isFinite(value.bpm) && Number(value.bpm) >= 40 && Number(value.bpm) <= 220 &&
    repetitions.includes(Number(value.repetitions)) && countIns.includes(Number(value.countInBeats)) &&
    (value.trainerMode === "self" || value.trainerMode === "scored") && sources.includes(String(value.source)) && audioVoices.includes(String(value.audioVoice)) &&
    typeof value.tempoBuild === "boolean" && typeof value.tempoLadder === "boolean" && [2, 5, 10].includes(Number(value.tempoStep)) &&
    (value.tempoRampEnabled === undefined || typeof value.tempoRampEnabled === "boolean") &&
    (value.tempoRampTargetBpm === undefined || Number.isInteger(value.tempoRampTargetBpm) && value.tempoRampTargetBpm >= 40 && value.tempoRampTargetBpm <= 220) &&
    [70, 80, 90, 95].includes(Number(normalized.tempoTarget)) && (normalized.tempoFailure === "repeat" || normalized.tempoFailure === "lower") &&
    [70, 80, 85, 90, 95].includes(Number(normalized.pathAccuracyTarget)) && [25, 35, 50, 75].includes(Number(normalized.pathTimingTarget)) &&
    typeof value.loopEnabled === "boolean" && Number.isFinite(value.loopStartBeat) && Number(value.loopStartBeat) >= 1 &&
    Number.isFinite(value.loopEndBeat) && Number(value.loopEndBeat) >= Number(value.loopStartBeat) &&
    typeof value.fillPractice === "boolean" && typeof value.fillPatternId === "string" &&
    (!value.fillPatternId || validIds.has(value.fillPatternId)) && [1, 2, 4].includes(Number(value.fillAfterBars)) &&
    ["alternating", "paradiddle", "double-strokes"].includes(String(value.handPattern)) &&
    (value.leadHand === "R" || value.leadHand === "L") && ["off", "beats", "subdivisions"].includes(String(value.spokenCount)) &&
    typeof value.dynamicsPractice === "boolean" && typeof value.practicePathId === "string" && value.practicePathId.length <= 100 &&
    (value.tempoLadderAdaptive === undefined || typeof value.tempoLadderAdaptive === "boolean") && (value.hapticCues === undefined || typeof value.hapticCues === "boolean");
  const extendedValid = valid && ["straight", "shuffle", "laid-back", "shuffle-laid-back"].includes(String(normalized.feel ?? "straight")) &&
    ["all", "backbeat", "subdivisions", "sparse-bars", "progressive-silence"].includes(String(normalized.clickMode ?? "all")) &&
    ["all", "hands", "feet"].includes(String(normalized.limbFocus ?? "all")) &&
    ["off", "fill", "crash", "loud", "soft", "dropout", "accent-shift", "custom", "random"].includes(String(normalized.cueMode)) &&
    TRAINER_VOICES.includes(normalized.cueVoice as TrainerVoice) &&
    cueSequenceValid && Boolean(normalizeTrainerCueSequence(normalized.cueSequence)) &&
    Number.isInteger(normalized.cueBeat) && Number(normalized.cueBeat) >= 1 && Number(normalized.cueBeat) <= 16 &&
    [1, 2, 4].includes(Number(normalized.cueEveryBars)) && [1, 2].includes(Number(normalized.cueLeadBeats)) && typeof normalized.cueAdaptive === "boolean" &&
    Number.isFinite(normalized.trainerDrumLevel) && Number(normalized.trainerDrumLevel) >= 0 && Number(normalized.trainerDrumLevel) <= 100 &&
    Number.isFinite(normalized.trainerClickLevel) && Number(normalized.trainerClickLevel) >= 0 && Number(normalized.trainerClickLevel) <= 100 &&
    ["hat", "woodblock", "beep"].includes(String(normalized.clickSound)) &&
    ["studio", "alternate", "custom"].includes(String(normalized.trainerKit)) && trainerVoiceLevels !== null && trainerVoiceMix !== null && trainerEffects !== null;
  const coachingValid = (value.swingRatio === undefined || (Number.isFinite(value.swingRatio) && value.swingRatio >= 0.5 && value.swingRatio <= 0.75)) && (value.pocketMs === undefined || (Number.isFinite(value.pocketMs) && value.pocketMs >= 0 && value.pocketMs <= 80)) && (value.learningMode === undefined || ['normal', 'listen-copy-solo', 'build-limbs'].includes(value.learningMode)) && (value.phraseBars === undefined || [0, 4, 8, 16].includes(value.phraseBars)) && (value.variationId === undefined || (typeof value.variationId === "string" && ["base", "kick-pickups", "displaced-backbeat", "hat-space"].includes(value.variationId))) && (value.dynamicsExercise === undefined || ["contrast", "crescendo", "evenness"].includes(value.dynamicsExercise));
  if (!extendedValid || !coachingValid || midiMap === null || midiArticulationMap === null || midiVelocityRanges === null || midiHands === null || midiHandChannels === null) throw new Error("This Trainer setup is incomplete, unsupported, or refers to patterns that are not in your library.");
  return { ...normalized, trainerVoiceLevels: trainerVoiceLevels ?? { ...DEFAULT_TRAINER_VOICE_LEVELS }, trainerVoiceMix: trainerVoiceMix ?? {}, trainerEffects: trainerEffects ?? { ...DEFAULT_DRUM_EFFECTS }, tempoLadderAdaptive: normalized.tempoLadderAdaptive as boolean, hapticCues: normalized.hapticCues as boolean, feel: normalized.feel ?? "straight", clickMode: normalized.clickMode ?? "all", limbFocus: normalized.limbFocus ?? "all", cueEveryBars: normalized.cueEveryBars as TrainerCueDensity, cueLeadBeats: normalized.cueLeadBeats as TrainerCueLead, customPatterns, ...(midiMap ? { midiMap: midiMap as Record<number, TrainerVoice | null> } : {}), ...(midiArticulationMap ? { midiArticulations: midiArticulationMap as Record<number, MidiArticulation | null> } : {}), ...(midiVelocityRanges ? { midiVelocityRanges } : {}), ...(midiHands ? { midiHands: midiHands as Record<number, "R" | "L" | null> } : {}), ...(midiHandChannels ? { midiHandChannels } : {}) } as TrainerSetupTransfer;
}

export const TRAINER_PRACTICE_PATHS = [
  { id: "backbeat", name: "Backbeat foundations", patternIds: ["quarter-pulse", "first-beat", "two-beat-rock", "straight-pop", "kick-pickup-intro"] },
  { id: "fills", name: "Fills: pulse to orchestration", patternIds: ["fill-quarter-note-snare", "fill-eighth-note-snare", "fill-beat-four-sixteenths", "fill-last-two-beats-sixteenths", "fill-linear-kick-snare-tom"] },
  { id: "odd-meter", name: "Odd meter: 5/4 to 9/8", patternIds: ["five-four-drive", "seven-eight-group", "five-four-two-three", "nine-eight-grouping"] },
  { id: "dynamics", name: "Dynamics: accents and control", patternIds: ["two-bar-hat-dynamics", "disco-open-hat", "jazz-swing", "four-over-three-accent"] },
  { id: "ghost-notes", name: "Ghost notes: quiet taps and strong backbeats", patternIds: ["ghost-note-pocket", "rnb-sixteenth-pocket", "funk-linear-basics"] },
  { id: "syncopation", name: "Syncopation: offbeat kicks and displaced accents", patternIds: ["rock-syncopation-step", "rock-syncopation-two", "syncopated-funk", "broken-beat"] },
  { id: "independence", name: "Limb independence: separate parts, steady pulse", patternIds: ["two-beat-rock", "bossa-nova", "afrobeat-interlock", "funk-linear-basics"] }
] as const;

function formatBeat(beat: number) {
  return Number.isInteger(beat) ? String(beat) : beat.toFixed(1);
}
