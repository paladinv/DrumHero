import { classifyOffset, findClosestExpected, summarizeHits } from './scoring';
import type { Instrument, Level, MidiArticulation, PatternHit, RatedHit, TrainerVoice } from './types';
import type { ArrangementBar } from './song-builder';

export const SIGHT_HISTORY_KEY = 'drum-hero:sight-reading:v1';
export const SIGHT_HISTORY_CHANGED_EVENT = 'drum-hero:sight-reading-change';
export const SIGHT_LIBRARY_CHANGED_EVENT = 'drum-hero:sight-reading-library-change';
export const SIGHT_SEEN_KEY = 'drum-hero:sight-reading-seen:v1';
export const SIGHT_VERSION = 1;
export const SIGHT_VOICES: Instrument[] = ['kick', 'snare', 'hihat', 'tom', 'crash'];
export function isSightVoice(voice: TrainerVoice): voice is Instrument { return SIGHT_VOICES.some(candidate => candidate === voice); }
function sightVoiceOrder(voice: TrainerVoice) { return SIGHT_VOICES.findIndex(candidate => candidate === voice); }
export type SightStyle = 'varied' | 'rock' | 'shuffle' | 'fill' | 'half-time' | 'funk' | 'latin';
export type SightRhythmFocus = 'mixed' | 'quarters' | 'eighths' | 'sixteenths' | 'triplets' | 'quintuplets' | 'septuplets';
export type SightDensity = 'light' | 'balanced' | 'dense';
export type SightCountSubdivision = 'quarter' | 'eighth' | 'sixteenth';
export type SightMeter = '2/4' | '3/4' | '4/4' | '5/4' | '6/8' | '7/8' | '9/8' | '12/8';
export type SightRudiment = 'flam' | 'drag' | 'buzz-roll' | 'double-stroke' | 'paradiddle' | 'six-stroke-roll' | 'paradiddle-diddle' | 'ratamacue' | 'flam-accent';
export type SightTempoShape = 'steady' | 'accelerando' | 'ritardando';
export type SightSettings = { level: Level; bpm: number; bars: number; meter: SightMeter; mixedMeters?: boolean; mixedSubdivisions?: boolean; tempoShape?: SightTempoShape; articulationFocus?: MidiArticulation | null; dynamicsFocus?: boolean; rudimentFocus?: SightRudiment | null; triplets: boolean; snareOnly: boolean; focusVoice: Instrument | 'mixed'; focusRhythm: SightRhythmFocus; style: SightStyle; density: SightDensity };
export const DEFAULT_SIGHT_SETTINGS: SightSettings = { level: 'Beginner', bpm: 80, bars: 10, meter: '4/4', mixedMeters: false, mixedSubdivisions: false, tempoShape: 'steady', articulationFocus: null, dynamicsFocus: false, rudimentFocus: null, triplets: false, snareOnly: false, focusVoice: 'mixed', focusRhythm: 'mixed', style: 'varied', density: 'balanced' };
export type SightExercise = { version: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8; seed: number; settings: SightSettings; subdivision: 4 | 8 | 12 | 16 | 20 | 28 | 48; beatSubdivisions?: Array<8 | 12 | 16>; beatsPerBar: number; stepsPerBar: number; barMeters?: SightMeter[]; hits: PatternHit[]; sourceLabel?: string };
export type SightPhase = 'setup' | 'preview' | 'count-in' | 'playing' | 'results';
export type SightInput = 'keyboard' | 'touch' | 'midi' | 'audio-voices';
export type SightHit = { instrument: TrainerVoice; atMs: number; midiArticulation?: MidiArticulation; velocity?: number; sticking?: 'R' | 'L' };
export type SightFluency = Partial<Record<'quarters' | 'eighths' | 'sixteenths' | 'triplets' | 'quintuplets' | 'septuplets' | 'syncopation' | 'rests', number>>;
export type SightContextError = { context: 'after-rest' | 'barline-entry' | 'group-entry' | 'offbeat' | 'voice-change'; count: number };
export type SightTeacherReportLine = { bar: number; voice: Instrument; expected: number; misses: number; extras: number; early: number; late: number; meanOffsetMs: number | null };
export type SightAttempt = { id: string; playedAt: string; version: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8; seed: number; settings: SightSettings; source: SightInput; inputProfile: string; classification: 'reading' | 'practice' | 'assisted'; targetPlayback?: boolean; score: number; accuracy: number; dynamicAccuracy?: number | null; rudimentAccuracy?: number | null; contextErrors?: SightContextError[]; meanOffsetMs: number | null; timingSpreadMs?: number | null; pulseRecovery?: number | null; confidence?: number | null; inputCalibrated?: boolean; inputCalibrationSpreadMs?: number | null; inputCalibrationAt?: string | null; inputTimingCorrectionMs?: number; earlyHits?: number; lateHits?: number; fingerprint?: string; misses: number; extras: number; fluency?: SightFluency; voiceScores?: Partial<Record<Instrument, number>>; sourceLabel?: string; previewSeconds?: 0 | 5 | 10; countInBars?: 0 | 1 | 2; assignmentTitle?: string; assignmentDueDate?: string; assignmentMinimumAccuracy?: number };
export type SightSourcePattern = { id: string; label: string; level: Level; meter: string; subdivision: number; beats: number; bpm: number; hits: PatternHit[] };
export type SightCustomTemplate = { id: string; name: string; level: Level; meter: SightMeter; subdivision: 4 | 8 | 12 | 16 | 20 | 28 | 48; beatSubdivisions?: Array<8 | 12 | 16>; beats: number; bars?: number; hits: PatternHit[]; createdAt: string };
export const SIGHT_TEMPLATES_KEY = 'drum-hero:sight-reading-templates:v1';
export type SightPhrasePack = { version: 1; name: string; templates: SightCustomTemplate[] };

export function parseSightTemplates(raw: string | null): SightCustomTemplate[] {
  try {
    const value = JSON.parse(raw ?? '[]');
    if (!Array.isArray(value)) return [];
    const ids = new Set<string>();
    const rows = value.slice(-40).filter((item): item is SightCustomTemplate => {
      if (!item || typeof item !== 'object' || typeof item.id !== 'string' || !/^[a-z0-9-]{1,100}$/i.test(item.id) || ids.has(item.id) ||
          typeof item.name !== 'string' || !item.name.trim() || item.name.length > 80 || !['Beginner','Intermediate','Advanced'].includes(item.level) ||
          !['2/4','3/4','4/4','5/4','6/8','7/8','9/8','12/8'].includes(item.meter) || !sightMeters(item.level).includes(item.meter) || ![4,8,12,16,20,28,48].includes(item.subdivision) ||
          !Number.isFinite(item.beats) || item.beats !== sightMeterBeats(item.meter) || (item.bars !== undefined && ![1,2,4].includes(item.bars)) || !Array.isArray(item.hits) || item.hits.length < 1 || item.hits.length > 480 ||
          typeof item.createdAt !== 'string' || !Number.isFinite(Date.parse(item.createdAt))) return false;
      const beatCount = Math.round(item.beats) * (item.bars ?? 1);
      const mixedGrid = item.subdivision === 48;
      if ((item.level === 'Beginner' && [12,16,20,28,48].includes(item.subdivision)) || (item.level !== 'Advanced' && [12,20,28,48].includes(item.subdivision)) ||
          (sightMeterDenominator(item.meter) === 8 && item.subdivision !== 48 && item.subdivision % 8 !== 0) ||
          (mixedGrid && (!Array.isArray(item.beatSubdivisions) || item.beatSubdivisions.length !== beatCount || !item.beatSubdivisions.every((grid: number) => [8,12,16].includes(grid)))) ||
          (!mixedGrid && item.beatSubdivisions !== undefined)) return false;
      const steps = mixedGrid ? beatCount * 12 : Math.round(item.beats * item.subdivision / 4) * (item.bars ?? 1);
      if (!item.hits.every((hit: PatternHit) => hit && Number.isInteger(hit.step) && hit.step >= 0 && hit.step < steps && isSightVoice(hit.instrument) &&
          (hit.accent === undefined || typeof hit.accent === 'boolean') && (hit.sticking === undefined || hit.sticking === 'R' || hit.sticking === 'L') &&
          (hit.articulation === undefined || ['flam','drag','buzz'].includes(hit.articulation)) &&
          (hit.midiArticulationTarget === undefined || ['closed-hat','open-hat','pedal-hat','foot-splash','ride','crash','rimshot','side-stick'].includes(hit.midiArticulationTarget)))) return false;
      if (mixedGrid && !item.hits.every((hit: PatternHit) => { const grid = item.beatSubdivisions[Math.floor(hit.step / 12)]; return (hit.step % 12) % (12 / (grid / 4)) === 0; })) return false;
      const unique = new Set(item.hits.map((hit: PatternHit) => `${hit.step}/${hit.instrument}`));
      if (unique.size !== item.hits.length || [...new Set(item.hits.map((hit: PatternHit) => hit.step))].some(step => item.hits.filter((hit: PatternHit) => hit.step === step).length > 3)) return false;
      ids.add(item.id);
      return true;
    });
    return rows.map(item => ({ ...item, name: item.name.trim(), hits: item.hits.map(hit => ({ ...hit })) }));
  } catch { return []; }
}
export function createSightPhrasePack(name: string, templates: SightCustomTemplate[]): SightPhrasePack | null {
  const safeName = name.trim().slice(0, 80);
  const safeTemplates = parseSightTemplates(JSON.stringify(templates)).slice(-20);
  return safeName && safeTemplates.length ? { version: 1, name: safeName, templates: safeTemplates } : null;
}
export function importSightPhrasePack(raw: unknown, now = new Date().toISOString()): SightCustomTemplate[] {
  if (!raw || typeof raw !== 'object') return [];
  const value = raw as Partial<SightPhrasePack>;
  if (value.version !== 1 || typeof value.name !== 'string' || !value.name.trim() || value.name.length > 80 || !Array.isArray(value.templates) || value.templates.length < 1 || value.templates.length > 20) return [];
  const normalized = value.templates.map((template, index) => ({ ...template, id: `shared-${index + 1}-${String(template.id ?? 'phrase').replace(/[^a-z0-9-]/gi, '').slice(0, 70)}`, createdAt: now }));
  return parseSightTemplates(JSON.stringify(normalized));
}
export function sightMeterBeats(meter: SightMeter) { const [numerator, denominator] = meter.split('/').map(Number); return numerator * 4 / denominator; }
export function sightMeterNumerator(meter: SightMeter) { return Number(meter.split('/')[0]); }
export function sightMeterDenominator(meter: SightMeter) { return Number(meter.split('/')[1]); }
export function sightMeterGrouping(meter: SightMeter) {
  if (meter === '5/4') return '3+2';
  if (meter === '7/8') return '2+2+3';
  if (meter === '6/8') return '3+3';
  if (meter === '9/8') return '3+3+3';
  if (meter === '12/8') return '3+3+3+3';
  return meter === '4/4' ? '2+2' : meter === '2/4' || meter === '3/4' ? meter[0] : meter;
}
function sightExerciseVersion(settings: SightSettings): SightExercise['version'] { return settings.focusRhythm === 'quintuplets' ? 7 : settings.focusRhythm === 'septuplets' ? 8 : settings.mixedSubdivisions ? 6 : settings.rudimentFocus ? 5 : settings.dynamicsFocus ? 4 : settings.articulationFocus ? 3 : settings.mixedMeters ? 2 : 1; }
export function sightExerciseMeters(exercise: SightExercise): SightMeter[] { return exercise.barMeters?.length === exercise.settings.bars ? exercise.barMeters : Array.from({ length: exercise.settings.bars }, () => exercise.settings.meter); }
export function sightBarStarts(exercise: SightExercise): number[] {
  const starts: number[] = []; let step = 0;
  for (const meter of sightExerciseMeters(exercise)) { starts.push(step); step += Math.round(sightMeterBeats(meter) * exercise.subdivision / 4); }
  return starts;
}
export function sightBarSteps(exercise: SightExercise, bar: number) { return Math.round(sightMeterBeats(sightExerciseMeters(exercise)[bar] ?? exercise.settings.meter) * exercise.subdivision / 4); }
export function sightTotalSteps(exercise: SightExercise) { const starts = sightBarStarts(exercise); return starts.length ? starts.at(-1)! + sightBarSteps(exercise, starts.length - 1) : 0; }
export function sightStepBar(exercise: SightExercise, step: number) {
  const starts = sightBarStarts(exercise); let low = 0, high = starts.length;
  while (low < high) { const mid = (low + high) >>> 1; if (starts[mid] <= step) low = mid + 1; else high = mid; }
  return Math.max(0, Math.min(starts.length - 1, low - 1));
}
export function sightStepLocal(exercise: SightExercise, step: number) { const bar = sightStepBar(exercise, step); return step - (sightBarStarts(exercise)[bar] ?? 0); }
export function sightTotalBeats(exercise: SightExercise) { return sightExerciseMeters(exercise).reduce((sum, meter) => sum + sightMeterBeats(meter), 0); }
export function parseSightExerciseSnapshot(value: unknown): SightExercise | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Partial<SightExercise>;
  if (!Number.isInteger(row.seed) || row.seed! < 0 || row.seed! > 0xffffffff || ![1,2,3,4,5,6,7,8].includes(row.version as number) ||
      !row.settings || !Array.isArray(row.hits) || row.hits.length < 1 || row.hits.length > 10000 ||
      ![4,8,12,16,20,28,48].includes(row.subdivision as number) || !Number.isFinite(row.beatsPerBar) || !Number.isInteger(row.stepsPerBar) || row.stepsPerBar! < 1 ||
      (row.sourceLabel !== undefined && (typeof row.sourceLabel !== 'string' || row.sourceLabel.length > 160))) return null;
  const settings = normalizeSightSettings(row.settings as SightSettings);
  const version = row.version as SightExercise['version'];
  if (Object.entries(settings).some(([key, setting]) => JSON.stringify((row.settings as SightSettings)[key as keyof SightSettings]) !== JSON.stringify(setting))) return null;
  const barMeters = row.barMeters;
  if (barMeters !== undefined && (!Array.isArray(barMeters) || barMeters.length !== settings.bars || barMeters.some(meter => !sightMeters(settings.level).includes(meter)))) return null;
  const meters = barMeters?.length === settings.bars ? barMeters : Array.from({ length: settings.bars }, () => settings.meter);
  const beats = sightMeterBeats(meters[0]);
  const mixedGrid = row.subdivision === 48;
  const beatCount = Math.round(meters.reduce((sum, meter) => sum + sightMeterBeats(meter), 0));
  if (Math.abs(Number(row.beatsPerBar) - beats) > 0.0001 || row.stepsPerBar !== Math.round(beats * Number(row.subdivision) / 4) ||
      (mixedGrid && (!Array.isArray(row.beatSubdivisions) || row.beatSubdivisions.length !== beatCount || !row.beatSubdivisions.every(grid => [8,12,16].includes(grid)))) ||
      (!mixedGrid && row.beatSubdivisions !== undefined) || (settings.mixedMeters && version < 2) || (settings.articulationFocus && version < 3) || (settings.dynamicsFocus && version < 4) || (settings.rudimentFocus && version < 5) || (settings.mixedSubdivisions && version < 6) || (settings.focusRhythm === 'quintuplets' && version !== 7) || (settings.focusRhythm === 'septuplets' && version !== 8) || (mixedGrid && version !== 6) || (version === 6 && !mixedGrid) || (version === 7 && settings.focusRhythm !== 'quintuplets') || (version === 8 && settings.focusRhythm !== 'septuplets')) return null;
  if (settings.focusRhythm === 'quintuplets' && row.subdivision !== 20 || settings.focusRhythm === 'septuplets' && row.subdivision !== 28 || version === 7 && row.subdivision !== 20 || version === 8 && row.subdivision !== 28) return null;
  const totalSteps = meters.reduce((sum, meter) => sum + Math.round(sightMeterBeats(meter) * Number(row.subdivision) / 4), 0);
  if (!row.hits.every(hit => hit && Number.isInteger(hit.step) && hit.step >= 0 && hit.step < totalSteps && isSightVoice(hit.instrument) &&
      (hit.accent === undefined || typeof hit.accent === 'boolean') && (hit.sightSubdivision === undefined || [4,8,12,16,20,28].includes(hit.sightSubdivision)) &&
      (hit.velocityTarget === undefined || Number.isInteger(hit.velocityTarget) && hit.velocityTarget >= 1 && hit.velocityTarget <= 127) &&
      (hit.sticking === undefined || hit.sticking === 'R' || hit.sticking === 'L') &&
      (hit.articulation === undefined || ['flam','drag','buzz'].includes(hit.articulation)) &&
      (hit.midiArticulationTarget === undefined || ['closed-hat','open-hat','pedal-hat','foot-splash','ride','crash','rimshot','side-stick'].includes(hit.midiArticulationTarget)))) return null;
  if (mixedGrid && !row.hits.every(hit => { const grid = row.beatSubdivisions?.[Math.floor(hit.step / 12)]; return !!grid && (hit.step % 12) % (12 / (grid / 4)) === 0; })) return null;
  if (new Set(row.hits.map(hit => `${hit.step}/${hit.instrument}`)).size !== row.hits.length || [...new Set(row.hits.map(hit => hit.step))].some(step => row.hits!.filter(hit => hit.step === step).length > 3)) return null;
  return { ...row, seed: row.seed!, version: row.version as SightExercise['version'], settings, hits: row.hits.map(hit => ({ ...hit })), ...(barMeters ? { barMeters: [...barMeters] } : {}), ...(row.beatSubdivisions ? { beatSubdivisions: [...row.beatSubdivisions] } : {}) } as SightExercise;
}
export function sightBarBeatStarts(exercise: SightExercise) {
  const starts: number[] = []; let beat = 0;
  for (const meter of sightExerciseMeters(exercise)) { starts.push(beat); beat += sightMeterBeats(meter); }
  return starts;
}
export function sightBeatBar(exercise: SightExercise, beat: number) {
  const starts = sightBarBeatStarts(exercise); let low = 0, high = starts.length;
  while (low < high) { const mid = (low + high) >>> 1; if (starts[mid] <= beat) low = mid + 1; else high = mid; }
  return Math.max(0, Math.min(starts.length - 1, low - 1));
}
export function sightMeters(level: Level): SightSettings['meter'][] { return level === 'Beginner' ? ['4/4'] : level === 'Intermediate' ? ['4/4', '3/4', '2/4', '6/8'] : ['4/4', '3/4', '2/4', '5/4', '6/8', '7/8', '9/8', '12/8']; }
export function sightBarsForDuration(settings: Pick<SightSettings, 'bpm' | 'meter'> & Partial<Pick<SightSettings, 'level' | 'mixedMeters'>>, seconds: 30 | 60 | 90) {
  const meters = settings.level ? sightMeters(settings.level) : [settings.meter];
  const beatsPerBar = settings.mixedMeters ? meters.reduce((sum, meter) => sum + sightMeterBeats(meter), 0) / meters.length : sightMeterBeats(settings.meter);
  return Math.max(1, Math.min(80, Math.ceil(seconds * settings.bpm / (60 * beatsPerBar))));
}
/** Extracts a seeded, contiguous excerpt from a supported repertoire part. */
export function createSightExerciseFromPattern(settings: SightSettings, pattern: SightSourcePattern, seed: number): SightExercise | null {
  const meter = pattern.meter.match(/^(2\/4|3\/4|4\/4|5\/4|6\/8|7\/8|9\/8|12\/8)/)?.[1] as SightSettings['meter'] | undefined;
  const subdivision = pattern.subdivision;
  if (!meter || ![4, 8, 12, 16, 20, 28].includes(subdivision) || sightMeterDenominator(meter) === 8 && subdivision % 8 !== 0) return null;
  const beatsPerBar = sightMeterBeats(meter);
  if ([20, 28].includes(subdivision) && (pattern.level !== 'Advanced' || sightMeterDenominator(meter) !== 4)) return null;
  const stepsPerBar = Math.round(beatsPerBar * subdivision / 4);
  const sourceBars = Math.floor((pattern.beats + 0.00001) / beatsPerBar);
  if (sourceBars < 1 || stepsPerBar < 1) return null;
  const bars = Math.max(1, Math.min(80, settings.bars, sourceBars));
  const sourceRhythm: SightRhythmFocus = subdivision === 4 ? 'quarters' : subdivision === 8 ? 'eighths' : subdivision === 12 && pattern.level === 'Advanced' && sightMeterDenominator(meter) === 4 ? 'triplets' : subdivision === 16 && pattern.level !== 'Beginner' ? 'sixteenths' : subdivision === 20 ? 'quintuplets' : subdivision === 28 ? 'septuplets' : 'mixed';
  const finalSettings = normalizeSightSettings({ ...settings, level: pattern.level, meter, focusRhythm: sourceRhythm, mixedMeters: false, mixedSubdivisions: false, articulationFocus: null, rudimentFocus: null, bars });
  const choices = Math.max(1, sourceBars - bars + 1);
  const offset = (seed >>> 0) % choices * stepsPerBar;
  const hits = pattern.hits.filter(hit => isSightVoice(hit.instrument) && hit.step >= offset && hit.step < offset + bars * stepsPerBar)
    .map(hit => ({ ...hit, step: hit.step - offset }))
    .sort((a, b) => a.step - b.step || sightVoiceOrder(a.instrument) - sightVoiceOrder(b.instrument));
  if (!hits.length) return null;
  applyDynamicsTargets(hits, finalSettings);
  return { version: sightExerciseVersion(finalSettings), seed: seed >>> 0, settings: finalSettings, subdivision: subdivision as SightExercise['subdivision'], beatsPerBar, stepsPerBar, hits, sourceLabel: pattern.label.slice(0, 160) };
}
export function createSightExerciseFromTemplate(settings: SightSettings, template: SightCustomTemplate, seed: number): SightExercise {
  const hasMixedGrid = !!template.beatSubdivisions?.length;
  const templateRhythm: SightRhythmFocus = template.subdivision === 4 ? 'quarters' : template.subdivision === 8 ? 'eighths' : template.subdivision === 12 && template.level === 'Advanced' && sightMeterDenominator(template.meter) === 4 ? 'triplets' : template.subdivision === 16 && template.level !== 'Beginner' ? 'sixteenths' : template.subdivision === 20 ? 'quintuplets' : template.subdivision === 28 ? 'septuplets' : 'mixed';
  const normalized = normalizeSightSettings({ ...settings, level: template.level, meter: template.meter, focusRhythm: hasMixedGrid ? 'mixed' : templateRhythm, mixedMeters: false, mixedSubdivisions: hasMixedGrid, articulationFocus: null, rudimentFocus: null, bars: settings.bars });
  const stepsPerBar = hasMixedGrid ? Math.round(template.beats) * 12 : Math.round(template.beats * template.subdivision / 4);
  const phraseBars = Math.max(1, Math.min(4, template.bars ?? 1));
  const phraseSteps = stepsPerBar * phraseBars;
  const phrase = template.hits.map(hit => ({ ...hit }));
  const hits = Array.from({ length: Math.ceil(normalized.bars / phraseBars) }, (_, repeat) => phrase.map(hit => ({ ...hit, step: hit.step + repeat * phraseSteps }))).flat()
    .filter(hit => hit.step < normalized.bars * stepsPerBar);
  applyDynamicsTargets(hits, normalized);
  const phraseBeats = Math.round(template.beats) * phraseBars;
  const beatSubdivisions = hasMixedGrid ? Array.from({ length: Math.ceil(normalized.bars / phraseBars) }, () => template.beatSubdivisions!.slice(0, phraseBeats)).flat().slice(0, Math.round(normalized.bars * template.beats)) : undefined;
  const exercise: SightExercise = { version: sightExerciseVersion(normalized), seed: seed >>> 0, settings: normalized, subdivision: template.subdivision, ...(beatSubdivisions ? { beatSubdivisions } : {}), beatsPerBar: template.beats, stepsPerBar, hits: hits.sort((a, b) => a.step - b.step || sightVoiceOrder(a.instrument) - sightVoiceOrder(b.instrument)), sourceLabel: template.name };
  return exercise;
}
export function sightVoiceScores(exercise: SightExercise, rated: RatedHit[]): Partial<Record<Instrument, number>> {
  const scores: Partial<Record<Instrument, number>> = {};
  for (const voice of SIGHT_VOICES) {
    const targets = exercise.hits.filter(hit => hit.instrument === voice);
    if (!targets.length) continue;
    const matched = targets.filter(target => rated.some(hit => hit.step === target.step && hit.instrument === voice && (hit.rating === 'great' || hit.rating === 'good'))).length;
    scores[voice] = Math.round(matched * 100 / targets.length);
  }
  return scores;
}
export function createSightTeacherReport(exercise: SightExercise, rated: RatedHit[]): SightTeacherReportLine[] {
  const rows: SightTeacherReportLine[] = [];
  for (let bar = 0; bar < exercise.settings.bars; bar++) for (const voice of SIGHT_VOICES) {
    const expected = exercise.hits.filter(hit => hit.instrument === voice && sightStepBar(exercise, hit.step) === bar).length;
    const events = rated.filter(hit => hit.instrument === voice && hit.step !== undefined && sightStepBar(exercise, hit.step) === bar);
    if (!expected && !events.length) continue;
    const offsets = events.flatMap(hit => hit.offsetMs === null || hit.offsetMs === undefined ? [] : [hit.offsetMs]);
    rows.push({ bar: bar + 1, voice, expected, misses: events.filter(hit => hit.rating === 'miss').length, extras: events.filter(hit => hit.rating === 'extra').length,
      early: offsets.filter(offset => offset < -50).length, late: offsets.filter(offset => offset > 50).length,
      meanOffsetMs: offsets.length ? Math.round(offsets.reduce((sum, offset) => sum + offset, 0) / offsets.length) : null });
  }
  return rows;
}
export function isValidSightTeacherReport(value: unknown): value is SightTeacherReportLine[] {
  return Array.isArray(value) && value.length <= 400 && value.every(row => row && Number.isInteger(row.bar) && row.bar >= 1 && row.bar <= 80 &&
    SIGHT_VOICES.includes(row.voice) && Number.isInteger(row.expected) && row.expected >= 0 && row.expected <= 1000 &&
    ['misses', 'extras', 'early', 'late'].every(key => Number.isInteger(row[key as keyof SightTeacherReportLine]) && (row[key as keyof SightTeacherReportLine] as number) >= 0 && (row[key as keyof SightTeacherReportLine] as number) <= 1000) &&
    (row.meanOffsetMs === null || row.meanOffsetMs === undefined || Number.isInteger(row.meanOffsetMs) && Math.abs(row.meanOffsetMs) <= 100));
}
export function sightDynamicAccuracy(exercise: SightExercise, rated: RatedHit[]): number | null {
  if (!exercise.settings.dynamicsFocus) return null;
  const targets = exercise.hits.filter(hit => hit.velocityTarget !== undefined);
  if (!targets.length) return null;
  const correct = targets.filter(target => rated.some(hit => hit.step === target.step && hit.instrument === target.instrument &&
    hit.rating !== 'miss' && hit.rating !== 'extra' && hit.velocity !== undefined && Math.abs(hit.velocity - target.velocityTarget!) <= 18));
  return Math.round(correct.length * 100 / targets.length);
}
export function analyzeSightContextErrors(exercise: SightExercise, rated: RatedHit[]): SightContextError[] {
  const counts = new Map<SightContextError['context'], number>();
  const barStarts = sightBarStarts(exercise), meters = sightExerciseMeters(exercise), perBeat = exercise.subdivision / 4;
  const events = rated.filter(hit => hit.rating === 'miss' || hit.rating === 'extra');
  for (const error of events) {
    const step = Math.max(0, Math.min(sightTotalSteps(exercise) - 1, error.step ?? 0));
    const bar = sightStepBar(exercise, step), local = step - barStarts[bar], meter = meters[bar];
    const beat = local * 4 / exercise.subdivision;
    const previous = exercise.hits.filter(hit => hit.step < step).at(-1);
    const following = exercise.hits.find(hit => hit.step > step);
    const contexts: SightContextError['context'][] = [];
    if (local === 0) contexts.push('barline-entry');
    if (sightMeterGroupStarts(meter).some(start => Math.abs(start - beat) < 0.001)) contexts.push('group-entry');
    if (Math.abs(beat - Math.round(beat)) > 0.001) contexts.push('offbeat');
    if (error.rating === 'miss' && previous && step - previous.step > perBeat) contexts.push('after-rest');
    if ((previous && previous.instrument !== error.instrument) || (following && following.instrument !== error.instrument)) contexts.push('voice-change');
    for (const context of new Set(contexts)) counts.set(context, (counts.get(context) ?? 0) + 1);
  }
  return [...counts].map(([context, count]) => ({ context, count })).sort((a, b) => b.count - a.count || a.context.localeCompare(b.context));
}
export function assignSightSticking(hits: PatternHit[]): PatternHit[] {
  let handIndex = 0;
  return [...hits].sort((a, b) => a.step - b.step || sightVoiceOrder(a.instrument) - sightVoiceOrder(b.instrument)).map(hit => {
    if (hit.instrument === 'kick') return { ...hit };
    const sticking = hit.sticking ?? (handIndex % 2 === 0 ? 'R' : 'L');
    handIndex++;
    return { ...hit, sticking };
  });
}
/** Starting points, in quarter-note beats, for audible count-in group accents. */
export function sightMeterGroupStarts(meter: SightSettings['meter']): number[] {
  if (meter === '5/4') return [0, 3];
  if (meter === '7/8') return [0, 1, 2];
  if (meter === '6/8') return [0, 1.5];
  if (meter === '9/8') return [0, 1.5, 3];
  if (meter === '12/8') return [0, 1.5, 3, 4.5];
  return meter === '4/4' ? [0, 2] : [0];
}
export function sightArticulationVoice(articulation: MidiArticulation): Instrument {
  if (['open-hat', 'closed-hat', 'pedal-hat', 'foot-splash', 'ride'].includes(articulation)) return 'hihat';
  if (['rimshot', 'side-stick'].includes(articulation)) return 'snare';
  return 'crash';
}
function applyArticulationTargets(hits: PatternHit[], settings: SightSettings, starts: number[], lengths: number[]) {
  const articulation = settings.articulationFocus;
  if (!articulation) return hits;
  const voice = sightArticulationVoice(articulation);
  for (let bar = 0; bar < starts.length; bar++) {
    const start = starts[bar], end = start + lengths[bar];
    const existing = hits.find(hit => hit.instrument === voice && hit.step >= start && hit.step < end);
    if (existing) { existing.midiArticulationTarget = articulation; continue; }
    const step = Array.from({ length: lengths[bar] }, (_, local) => start + local).find(candidate => hits.filter(hit => hit.step === candidate).length < 3);
    if (step !== undefined) hits.push({ step, instrument: voice, accent: false, midiArticulationTarget: articulation });
  }
  return hits.sort((a, b) => a.step - b.step || sightVoiceOrder(a.instrument) - sightVoiceOrder(b.instrument));
}
function applyDynamicsTargets(hits: PatternHit[], settings: SightSettings) {
  if (!settings.dynamicsFocus) return hits;
  for (const hit of hits) {
    if (hit.accent) hit.velocityTarget = 105;
    else if ((hit.step * 11 + sightVoiceOrder(hit.instrument) * 7) % 7 === 0) hit.velocityTarget = 45;
    else hit.velocityTarget = 70;
  }
  return hits;
}
/** Suggests one small next step; retries and assisted attempts are filtered by the caller. */
export function adaptiveSightSettings(settings: SightSettings, accuracy: number, timingSpreadMs: number | null): SightSettings | null {
  const next = { ...settings };
  if (accuracy >= 88 && (timingSpreadMs === null || timingSpreadMs <= 55)) {
    if (next.focusRhythm === 'quarters') next.focusRhythm = 'eighths';
    else if (next.focusRhythm === 'eighths' && next.level !== 'Beginner') next.focusRhythm = 'sixteenths';
    else if (next.focusRhythm === 'sixteenths' && next.level === 'Advanced' && sightMeterDenominator(next.meter) === 4) next.focusRhythm = 'triplets';
    else if (next.focusRhythm === 'triplets' && next.level === 'Advanced' && sightMeterDenominator(next.meter) === 4) next.focusRhythm = 'quintuplets';
    else if (next.focusRhythm === 'quintuplets' && next.level === 'Advanced' && sightMeterDenominator(next.meter) === 4) next.focusRhythm = 'septuplets';
    else if (next.style === 'varied' && next.density === 'light') next.density = 'balanced';
    else if (next.style === 'varied' && next.density === 'balanced') next.density = 'dense';
    else if (next.bpm < 200) next.bpm = Math.min(200, next.bpm + 5);
    else return null;
  } else if (accuracy < 75 || (timingSpreadMs !== null && timingSpreadMs > 95)) {
    if (next.style === 'varied' && next.density === 'dense') next.density = 'balanced';
    else if (next.style === 'varied' && next.density === 'balanced') next.density = 'light';
    else if (next.bpm > 40) next.bpm = Math.max(40, next.bpm - 5);
    else return null;
  } else return null;
  return normalizeSightSettings(next);
}
export function adaptiveSightPreviewSeconds(current: 0 | 5 | 10, accuracy: number, timingSpreadMs: number | null): 0 | 5 | 10 | null {
  if (accuracy >= 88 && (timingSpreadMs === null || timingSpreadMs <= 55)) return current > 0 ? (current === 10 ? 5 : 0) : null;
  if (accuracy < 75 || (timingSpreadMs !== null && timingSpreadMs > 95)) return current < 10 ? (current === 0 ? 5 : 10) : null;
  return null;
}
/** Estimates whether the next two beats stayed in time after a miss or extra hit. */
export function sightPulseRecovery(exercise: SightExercise, rated: RatedHit[]): number | null {
  const errors = rated.filter(hit => hit.rating === 'miss' || hit.rating === 'extra').map(hit => hit.step).filter((step): step is number => step !== undefined);
  if (!errors.length) return null;
  const stepsPerBeat = exercise.subdivision / 4;
  const recoveryTargets = new Map<string, PatternHit>();
  for (const errorStep of errors) for (const target of exercise.hits) {
    if (target.step > errorStep && target.step <= errorStep + stepsPerBeat * 2) recoveryTargets.set(`${target.step}:${target.instrument}`, target);
  }
  if (!recoveryTargets.size) return null;
  let recovered = 0;
  for (const target of recoveryTargets.values()) {
    const played = rated.find(hit => hit.step === target.step && hit.instrument === target.instrument && hit.rating !== 'miss' && hit.rating !== 'extra');
    if (played && (played.rating === 'great' || played.rating === 'good')) recovered++;
  }
  return Math.round(recovered * 100 / recoveryTargets.size);
}
export function normalizeSightSettings(value: SightSettings): SightSettings {
  const level = ['Beginner', 'Intermediate', 'Advanced'].includes(value.level) ? value.level : 'Beginner';
  const meter = sightMeters(level).includes(value.meter) ? value.meter : '4/4';
  const requestedBars = Number(value.bars);
  const bars = Math.max(1, Math.min(80, Number.isFinite(requestedBars) ? Math.round(requestedBars) : 2));
  const focusRhythm = ['mixed', 'quarters', 'eighths', 'sixteenths', 'triplets', 'quintuplets', 'septuplets'].includes(value.focusRhythm) ? value.focusRhythm : 'mixed';
  const mixedMeters = level !== 'Beginner' && bars > 1 && value.mixedMeters === true;
  const rhythmAllowed = focusRhythm !== 'triplets' || level === 'Advanced' && !['7/8','6/8','9/8','12/8'].includes(meter) && !mixedMeters;
  const rhythmLevelAllowed = focusRhythm !== 'sixteenths' || level !== 'Beginner';
  const tupletAllowed = ['quintuplets', 'septuplets'].includes(focusRhythm) && level === 'Advanced' && sightMeterDenominator(meter) === 4 && !mixedMeters;
  const focusVoice = level === 'Beginner' && value.snareOnly ? 'snare' : value.focusVoice === 'mixed' || SIGHT_VOICES.includes(value.focusVoice) ? value.focusVoice : 'mixed';
  const styles: SightStyle[] = level === 'Beginner' ? ['varied', 'rock'] : level === 'Intermediate' ? ['varied', 'rock', 'fill', 'half-time', 'funk'] : ['varied', 'rock', 'shuffle', 'fill', 'half-time', 'funk', 'latin'];
  const style = styles.includes(value.style) && (value.style !== 'shuffle' || sightMeterDenominator(meter) !== 8 && !mixedMeters) ? value.style : 'varied';
  let normalizedRhythm = rhythmAllowed && rhythmLevelAllowed ? focusRhythm : 'mixed';
  if ((sightMeterDenominator(meter) === 8 || mixedMeters && level === 'Advanced') && normalizedRhythm === 'quarters') normalizedRhythm = 'eighths';
  const density: SightDensity = ['light','balanced','dense'].includes(value.density) ? value.density : 'balanced';
  const articulations: MidiArticulation[] = ['closed-hat','open-hat','pedal-hat','foot-splash','ride','crash','rimshot','side-stick'];
  const articulationFocus = level !== 'Beginner' && articulations.includes(value.articulationFocus as MidiArticulation) ? value.articulationFocus as MidiArticulation : null;
  const rudiments: SightRudiment[] = ['flam','drag','buzz-roll','double-stroke','paradiddle','six-stroke-roll','paradiddle-diddle','ratamacue','flam-accent'];
  const rudimentFocus = level === 'Advanced' && rudiments.includes(value.rudimentFocus as SightRudiment) ? value.rudimentFocus as SightRudiment : null;
  const finalMixedMeters = rudimentFocus ? false : mixedMeters;
  const mixedSubdivisions = level === 'Advanced' && value.mixedSubdivisions === true && !finalMixedMeters && sightMeterDenominator(meter) === 4 && rudimentFocus === null && !tupletAllowed;
  const tempoShape: SightTempoShape = ['steady','accelerando','ritardando'].includes(value.tempoShape ?? '') && bars > 1 ? value.tempoShape as SightTempoShape : 'steady';
  const resolvedRhythm = rhythmAllowed && rhythmLevelAllowed && (tupletAllowed && rudimentFocus === null || !['quintuplets','septuplets'].includes(focusRhythm)) ? focusRhythm : 'mixed';
  const useTupletRhythm = resolvedRhythm === 'quintuplets' || resolvedRhythm === 'septuplets';
  return { level, bpm: Math.max(40, Math.min(200, Math.round(Number(value.bpm) || 80))), bars, meter, mixedMeters: finalMixedMeters, mixedSubdivisions, tempoShape, articulationFocus: mixedSubdivisions ? null : articulationFocus, dynamicsFocus: level === 'Advanced' && value.dynamicsFocus === true, rudimentFocus, triplets: level === 'Advanced' && value.triplets === true && !['7/8','6/8','9/8','12/8'].includes(meter) && !finalMixedMeters && !mixedSubdivisions, snareOnly: level === 'Beginner' && value.snareOnly === true || rudimentFocus !== null, focusVoice: rudimentFocus ? 'snare' : focusVoice, focusRhythm: mixedSubdivisions ? 'mixed' : resolvedRhythm, style: rudimentFocus || mixedSubdivisions || useTupletRhythm ? 'varied' : style, density, };
}
export function sightBarBpm(exercise: SightExercise, bar: number) {
  const base = exercise.settings.bpm;
  const end = exercise.settings.tempoShape === 'accelerando' ? Math.min(200, base + 20) : exercise.settings.tempoShape === 'ritardando' ? Math.max(40, base - 20) : base;
  const progress = exercise.settings.bars <= 1 ? 0 : Math.max(0, Math.min(1, bar / (exercise.settings.bars - 1)));
  return Math.round(base + (end - base) * progress);
}
export function sightTimeAtBeat(exercise: SightExercise, beat: number) {
  const starts = sightBarBeatStarts(exercise), meters = sightExerciseMeters(exercise);
  let total = 0;
  for (let bar = 0; bar < exercise.settings.bars; bar++) {
    const barBeats = sightMeterBeats(meters[bar]), bpm = sightBarBpm(exercise, bar);
    const localBeat = beat - starts[bar];
    if (localBeat <= 0) return total;
    if (localBeat <= barBeats) return total + localBeat * 60000 / bpm;
    total += barBeats * 60000 / bpm;
  }
  return total;
}
export function sightBeatAtTime(exercise: SightExercise, elapsedMs: number) {
  let elapsed = Math.max(0, elapsedMs), beatStart = 0;
  const meters = sightExerciseMeters(exercise);
  for (let bar = 0; bar < exercise.settings.bars; bar++) {
    const beats = sightMeterBeats(meters[bar]), duration = beats * 60000 / sightBarBpm(exercise, bar);
    if (elapsed <= duration || bar === exercise.settings.bars - 1) return beatStart + Math.min(beats, elapsed * sightBarBpm(exercise, bar) / 60000);
    elapsed -= duration; beatStart += beats;
  }
  return sightTotalBeats(exercise);
}
export function sightTimeAtStep(exercise: SightExercise, step: number) {
  const bar = sightStepBar(exercise, step), local = step - (sightBarStarts(exercise)[bar] ?? 0);
  return sightTimeAtBeat(exercise, (sightBarBeatStarts(exercise)[bar] ?? 0) + local * 4 / exercise.subdivision);
}
export function sightBpmAtStep(exercise: SightExercise, step: number) { return sightBarBpm(exercise, sightStepBar(exercise, step)); }
export function sightFingerprint(exercise: SightExercise) {
  const meters = sightExerciseMeters(exercise), meterSignature = meters.every(meter => meter === meters[0]) ? meters[0] : meters.join('-');
  const extendedSignature = exercise.settings.rudimentFocus || exercise.settings.tempoShape && exercise.settings.tempoShape !== 'steady' || exercise.beatSubdivisions?.length
    ? `:${exercise.settings.rudimentFocus ?? ''}:${exercise.settings.tempoShape ?? 'steady'}:${exercise.beatSubdivisions?.join('-') ?? ''}`
    : '';
  return `${meterSignature}:${exercise.subdivision}${extendedSignature}:${exercise.hits.map(h => `${h.step}/${h.instrument}/${Number(h.accent ?? false)}${h.articulation ? `/${h.articulation}` : ''}${h.sticking ? `/${h.sticking}` : ''}${h.midiArticulationTarget ? `/${h.midiArticulationTarget}` : ''}${h.velocityTarget === undefined ? '' : `/v${h.velocityTarget}`}`).join(',')}`;
}
/** v1 LCG and integer template choices are mirrored in Swift; fixtures pin the wire-independent musical output. */
export function generateSightExercise(settings: SightSettings, seed: number, previous?: string): SightExercise {
  const config = normalizeSightSettings(settings);
  if (config.mixedSubdivisions) return generateMixedSubdivisionExercise(config, seed, previous);
  if (config.mixedMeters) return generateMixedSightExercise(config, seed, previous);
  let actualSeed = seed >>> 0;
  for (let attempt = 0; ; attempt++, actualSeed = (actualSeed + 1) >>> 0) {
    let state = actualSeed;
    const next = (max: number) => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return Math.floor(state / 4294967296 * max); };
    const beatsPerBar = sightMeterBeats(config.meter);
    const subdivision = config.rudimentFocus ? 16 : config.focusRhythm === 'quintuplets' ? 20 : config.focusRhythm === 'septuplets' ? 28 : config.style === 'shuffle' ? 12 : config.focusRhythm === 'quarters' ? 4 : config.focusRhythm === 'eighths' ? 8 : config.focusRhythm === 'sixteenths' ? 16 : config.focusRhythm === 'triplets' ? 12 : config.triplets ? 12 : config.level === 'Beginner' ? (actualSeed % 2 === 0 ? 4 : 8) : 16;
    const stepsPerBar = Math.round(beatsPerBar * subdivision / 4);
    const hits: PatternHit[] = [];
    // Each beat chooses a small playable rhythm; at most two hands plus one foot at any instant.
    const templates = subdivision === 4 ? [[0], [0], [], [0]] : subdivision === 8 ? [[0], [0, 1], [1], []] : subdivision === 12 ? [[0, 1, 2], [0, 2], [1], []] : subdivision === 20 ? [[0], [0, 2], [1, 3], [0, 2, 4], [2, 4], []] : subdivision === 28 ? [[0], [0, 2, 4], [1, 3, 5], [0, 2, 4, 6], [0, 3, 6], []] : [[0, 2], [0, 3], [1, 2], [0, 1, 3], [2], []];
    const unit = subdivision / 4;
    for (let bar = 0; bar < config.bars; bar++) {
      if (config.rudimentFocus) {
        const start = bar * stepsPerBar;
        for (let i = hits.length - 1; i >= 0; i--) if (hits[i].instrument === 'snare' && hits[i].step >= start && hits[i].step < start + stepsPerBar) hits.splice(i, 1);
        const sequences: Record<SightRudiment, Array<'R' | 'L'>> = {
          flam: ['R','L','R','L'], drag: ['R','L','R','L'], 'buzz-roll': ['R','L','R','L'], 'double-stroke': ['R','R','L','L'],
          paradiddle: ['R','L','R','R','L','R','L','L'], 'six-stroke-roll': ['R','L','L','R','R','L'],
          'paradiddle-diddle': ['R','L','R','R','L','L'], ratamacue: ['R','L','R','L','R','L'], 'flam-accent': ['R','L','R','L'],
        };
        const sticking = sequences[config.rudimentFocus];
        const pattern = config.rudimentFocus === 'double-stroke' ? [0, 1, 4, 5] : sticking.map((_, index) => Math.floor(index * stepsPerBar / sticking.length));
        pattern.forEach((offset, index) => {
          const articulation: PatternHit['articulation'] = config.rudimentFocus === 'flam' || config.rudimentFocus === 'flam-accent' && index % 2 === 0 ? 'flam' : config.rudimentFocus === 'drag' || config.rudimentFocus === 'ratamacue' && index === 0 ? 'drag' : config.rudimentFocus === 'buzz-roll' ? 'buzz' : undefined;
          const accent = ['six-stroke-roll','paradiddle-diddle','ratamacue'].includes(config.rudimentFocus ?? '') && (index === 0 || index === 3) || config.rudimentFocus === 'flam-accent' && index % 2 === 0;
          hits.push({ step: start + Math.min(stepsPerBar - 1, offset), instrument: 'snare', sticking: sticking[index % sticking.length], accent, ...(articulation ? { articulation } : {}) });
        });
      } else if (['half-time', 'funk', 'latin'].includes(config.style)) {
        const beats = Math.ceil(beatsPerBar);
        const offbeat = Math.floor(unit / 2);
        const handVoice: Instrument = config.focusVoice !== 'mixed' && config.focusVoice !== 'kick' && config.focusVoice !== 'hihat' ? config.focusVoice : 'snare';
        for (let beat = 0; beat < beats; beat++) {
          const base = beat * unit;
          if (base >= stepsPerBar) continue;
          const hats = subdivision === 4 ? [0] : config.style === 'latin' ? [0, Math.max(1, unit - 1)] : [0, offbeat];
          if (config.focusVoice === 'mixed' || config.focusVoice === 'hihat') for (const offset of hats) if (base + offset < stepsPerBar) hits.push({ step: bar * stepsPerBar + base + offset, instrument: 'hihat', accent: offset === 0 && beat % 2 === 0 });
          const kickBeats = config.style === 'half-time' ? [0] : config.style === 'funk' ? [0, 2] : [0, Math.max(1, beats - 1)];
          const snareBeats = config.style === 'half-time' ? [2] : config.style === 'funk' ? [1, 3] : [1, Math.max(1, beats - 1)];
          const includeKick = config.focusVoice === 'mixed' || config.focusVoice === 'kick';
          const includeHand = config.focusVoice === 'mixed' || !['kick', 'hihat'].includes(config.focusVoice);
          if (includeKick && kickBeats.includes(beat)) hits.push({ step: bar * stepsPerBar + base, instrument: 'kick', accent: beat === 0 });
          if (includeKick && config.style === 'funk' && beat === Math.min(3, beats - 1) && offbeat > 0 && base + offbeat < stepsPerBar) hits.push({ step: bar * stepsPerBar + base + offbeat, instrument: 'kick', accent: false });
          if (includeHand && snareBeats.includes(beat)) hits.push({ step: bar * stepsPerBar + base, instrument: handVoice, accent: beat === 1 || beat === 3 });
          if (includeHand && config.style === 'latin' && beat === Math.min(2, beats - 1) && offbeat > 0 && base + offbeat < stepsPerBar) hits.push({ step: bar * stepsPerBar + base + offbeat, instrument: handVoice, accent: false });
        }
        continue;
      }
      if (config.style === 'rock' || config.style === 'shuffle' || config.style === 'fill') {
        const beats = Math.ceil(beatsPerBar);
        const hats = subdivision === 4 ? [0] : subdivision === 12 ? [0, 2] : [0, 2];
        const kickBeats = config.meter === '7/8' ? [0, 2] : beats >= 5 ? [0, 3] : [0, 2];
        const snareBeats = config.meter === '7/8' ? [1, 3] : beats >= 5 ? [2, 4] : [1, 3];
        const handVoice: Instrument = config.focusVoice !== 'mixed' && config.focusVoice !== 'kick' && config.focusVoice !== 'hihat' ? config.focusVoice : 'snare';
        for (let beat = 0; beat < beats; beat++) {
          const base = beat * unit;
          if (base >= stepsPerBar) continue;
          const isFillTail = config.style === 'fill' && bar === config.bars - 1 && beat >= Math.max(0, beats - 2);
          if (config.focusVoice === 'mixed' || config.focusVoice === 'hihat') {
            for (const offset of hats) if (base + offset < stepsPerBar) hits.push({ step: bar * stepsPerBar + base + offset, instrument: 'hihat', accent: false });
          }
          if (isFillTail) {
            const fillOffsets = subdivision === 4 ? [0] : subdivision === 12 ? [0, 2] : [0, 1, 2, 3];
            for (const offset of fillOffsets) {
              const step = bar * stepsPerBar + base + offset;
              const fillVoice = config.focusVoice === 'mixed' ? (offset % 2 ? 'tom' : 'snare') : config.focusVoice;
              if (step < (bar + 1) * stepsPerBar && !hits.some(hit => hit.step === step && hit.instrument === fillVoice)) hits.push({ step, instrument: fillVoice, accent: offset === 0 });
            }
            continue;
          }
          if (kickBeats.includes(beat) && (config.focusVoice === 'mixed' || config.focusVoice === 'kick')) hits.push({ step: bar * stepsPerBar + base, instrument: 'kick', accent: beat === 0 });
          if (snareBeats.includes(beat) && (config.focusVoice === 'mixed' || config.focusVoice !== 'kick' && config.focusVoice !== 'hihat')) hits.push({ step: bar * stepsPerBar + base, instrument: handVoice, accent: beat === 1 || beat === 3 });
        }
        continue;
      }
      for (let beat = 0; beat < beatsPerBar; beat++) {
      const densityTemplates = config.density === 'balanced' ? templates : subdivision === 4
        ? templates
        : subdivision === 8
          ? (config.density === 'light' ? [[0], [0], [], [0]] : [[0, 1], [0, 1], [1], [0]])
          : subdivision === 12
            ? (config.density === 'light' ? [[0], [0], [2], []] : [[0, 1, 2], [0, 2], [1, 2], [0, 1, 2]])
            : subdivision === 20 || subdivision === 28
              ? (config.density === 'light' ? [[0], [0], [Math.floor(unit / 2)], []] : templates.slice(0, 4))
              : (config.density === 'light' ? [[0], [0, 2], [2], []] : [[0, 1, 2, 3], [0, 2, 3], [0, 1, 3], [1, 2, 3]]);
      const template = densityTemplates[next(densityTemplates.length)];
        for (const offset of template) {
          const localStep = beat * unit + offset;
          if (localStep >= stepsPerBar) continue;
          const step = bar * stepsPerBar + localStep;
          let instrument: Instrument = config.focusVoice !== 'mixed' ? config.focusVoice : 'snare';
          if (config.focusVoice === 'mixed' && !config.snareOnly) instrument = config.level === 'Advanced' ? SIGHT_VOICES[1 + next(4)] : next(3) === 0 ? 'snare' : 'hihat';
          const accent = config.level !== 'Beginner' && next(4) === 0;
          hits.push({ step, instrument, accent });
          if (config.focusVoice === 'mixed' && !config.snareOnly && offset === 0 && next(3) === 0) hits.push({ step, instrument: 'kick', accent: false });
        }
      }
      if (!hits.some(hit => hit.step >= bar * stepsPerBar)) hits.push({ step: bar * stepsPerBar, instrument: config.focusVoice === 'mixed' ? 'snare' : config.focusVoice, accent: false });
    }
    hits.sort((a, b) => a.step - b.step || sightVoiceOrder(a.instrument) - sightVoiceOrder(b.instrument));
    applyArticulationTargets(hits, config, Array.from({ length: config.bars }, (_, bar) => bar * stepsPerBar), Array.from({ length: config.bars }, () => stepsPerBar));
    applyDynamicsTargets(hits, config);
    const exercise: SightExercise = { version: sightExerciseVersion(config), seed: actualSeed, settings: config, subdivision, beatsPerBar, stepsPerBar, hits };
    if (!previous || sightFingerprint(exercise) !== previous || attempt >= 100) return exercise;
  }
}
function generateMixedSubdivisionExercise(config: SightSettings, seed: number, previous?: string): SightExercise {
  let actualSeed = seed >>> 0;
  for (let attempt = 0; ; attempt++, actualSeed = (actualSeed + 1) >>> 0) {
    let state = actualSeed;
    const next = (max: number) => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return Math.floor(state / 4294967296 * max); };
    const beatSubdivisions: Array<8 | 12 | 16> = [];
    const hits: PatternHit[] = [];
    const stepsPerBeat = 12, beatsPerBar = sightMeterBeats(config.meter), stepsPerBar = Math.round(beatsPerBar * stepsPerBeat);
    const grids: Array<8 | 12 | 16> = [8, 12, 16];
    const templates: Record<8 | 12 | 16, number[][]> = {
      8: config.density === 'light' ? [[0], [0], [1], []] : [[0], [0, 1], [1], []],
      12: config.density === 'light' ? [[0], [0, 2], [2], []] : [[0, 2], [0, 1, 2], [1], []],
      16: config.density === 'light' ? [[0], [0, 2], [2], []] : [[0, 2], [0, 1, 3], [1, 2], [3], []],
    };
    for (let bar = 0; bar < config.bars; bar++) {
      const barStart = bar * stepsPerBar;
      for (let beat = 0; beat < beatsPerBar; beat++) {
        const subdivision = grids[next(grids.length)]; beatSubdivisions.push(subdivision);
        const slots = subdivision / 4, slotSpacing = stepsPerBeat / slots;
        const chosen = templates[subdivision][next(templates[subdivision].length)];
        for (const slot of chosen) {
          const step = barStart + beat * stepsPerBeat + slot * slotSpacing;
          let instrument: Instrument = config.focusVoice !== 'mixed' ? config.focusVoice : config.snareOnly ? 'snare' : SIGHT_VOICES[next(SIGHT_VOICES.length)];
          const atStep = hits.filter(hit => hit.step === step);
          if (atStep.length >= 3 || atStep.some(hit => hit.instrument === instrument)) continue;
          hits.push({ step, instrument, accent: beat === 0 && slot === 0 && bar % 2 === 0, sightSubdivision: subdivision });
          if (config.focusVoice === 'mixed' && !config.snareOnly && slot === 0 && next(4) === 0 && atStep.length < 2 && !hits.some(hit => hit.step === step && hit.instrument === 'kick')) {
            hits.push({ step, instrument: 'kick', accent: false, sightSubdivision: subdivision });
          }
        }
      }
      if (!hits.some(hit => hit.step >= barStart && hit.step < barStart + stepsPerBar)) hits.push({ step: barStart, instrument: config.focusVoice === 'mixed' ? 'snare' : config.focusVoice, sightSubdivision: beatSubdivisions[bar * beatsPerBar] ?? 8 });
    }
    hits.sort((a, b) => a.step - b.step || sightVoiceOrder(a.instrument) - sightVoiceOrder(b.instrument));
    applyArticulationTargets(hits, config, Array.from({ length: config.bars }, (_, bar) => bar * stepsPerBar), Array.from({ length: config.bars }, () => stepsPerBar));
    applyDynamicsTargets(hits, config);
    const exercise: SightExercise = { version: 6, seed: actualSeed, settings: config, subdivision: 48, beatSubdivisions, beatsPerBar, stepsPerBar, hits };
    if (!previous || sightFingerprint(exercise) !== previous || attempt >= 100) return exercise;
  }
}
/** v2 composes meter-specific one-bar phrases on a shared quarter-note grid. */
function generateMixedSightExercise(config: SightSettings, seed: number, previous?: string): SightExercise {
  let actualSeed = seed >>> 0;
  for (let retry = 0; retry < 100; retry++, actualSeed = (actualSeed + 1) >>> 0) {
    let state = actualSeed;
    const next = (max: number) => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return Math.floor(state / 4294967296 * max); };
    const choices = sightMeters(config.level);
    const barMeters: SightMeter[] = [config.meter];
    for (let bar = 1; bar < config.bars; bar++) {
      const nextChoices = choices.filter(meter => meter !== barMeters[bar - 1]);
      barMeters.push(nextChoices[next(nextChoices.length)] ?? config.meter);
    }
    const hits: PatternHit[] = [], starts: number[] = [], lengths: number[] = []; let startStep = 0;
    for (let bar = 0; bar < config.bars; bar++) {
      const meter = barMeters[bar], barSettings = normalizeSightSettings({ ...config, meter, mixedMeters: false, bars: 1 });
      starts.push(startStep);
      const barSeed = (actualSeed + Math.imul(bar + 1, 0x9e3779b9)) >>> 0;
      const phrase = generateSightExercise(barSettings, barSeed);
      hits.push(...phrase.hits.map(hit => ({ ...hit, step: hit.step + startStep })));
      lengths.push(Math.round(sightMeterBeats(meter) * phrase.subdivision / 4));
      startStep += lengths.at(-1)!;
    }
    applyArticulationTargets(hits, config, starts, lengths);
    applyDynamicsTargets(hits, config);
    const first = generateSightExercise(normalizeSightSettings({ ...config, mixedMeters: false, bars: 1 }), actualSeed);
    const exercise: SightExercise = { version: config.dynamicsFocus ? 4 : config.articulationFocus ? 3 : 2, seed: actualSeed, settings: config, subdivision: first.subdivision, beatsPerBar: sightMeterBeats(barMeters[0]), stepsPerBar: Math.round(sightMeterBeats(barMeters[0]) * first.subdivision / 4), barMeters, hits: hits.sort((a, b) => a.step - b.step || sightVoiceOrder(a.instrument) - sightVoiceOrder(b.instrument)) };
    if (!previous || sightFingerprint(exercise) !== previous || retry === 99) return exercise;
  }
  throw new Error('Could not generate a mixed-meter exercise.');
}
/** Generates a new phrase without repeating any of the learner's recently seen phrases. */
export function generateFreshSightExercise(settings: SightSettings, seed: number, recentFingerprints: readonly string[] = []): SightExercise {
  let candidate = seed >>> 0;
  const recent = new Set(recentFingerprints.slice(-32));
  for (let attempt = 0; attempt <= 32; attempt++) {
    const exercise = generateSightExercise(settings, candidate);
    if (!recent.has(sightFingerprint(exercise))) return exercise;
    candidate = (candidate + 1) >>> 0;
  }
  return generateSightExercise(settings, candidate);
}
export function recentSightFingerprints(history: readonly SightAttempt[], limit = 24): string[] {
  return history.slice(-limit).map(row => row.fingerprint ?? sightFingerprint(generateSightExercise(row.settings, row.seed)));
}
export function parseSightFingerprints(raw: string | null): string[] {
  try {
    const value = JSON.parse(raw ?? '[]');
    return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string' && entry.length > 0 && entry.length <= 20000).slice(-32) : [];
  } catch { return []; }
}
/** Plain-language event list for screen readers and assistive reading tools. */
export function describeSightExercise(exercise: SightExercise): string {
  if (exercise.subdivision === 48 && exercise.beatSubdivisions) {
    const barStarts = sightBarStarts(exercise), beatStarts = sightBarBeatStarts(exercise), meters = sightExerciseMeters(exercise);
    return Array.from({ length: exercise.settings.bars }, (_, bar) => {
      const events: string[] = [];
      const beats = sightMeterBeats(meters[bar]);
      for (let beat = 0; beat < beats; beat++) {
        const grid = exercise.beatSubdivisions?.[Math.round(beatStarts[bar] + beat)] ?? 8;
        const slots = grid / 4, spacing = 48 / grid;
        for (let slot = 0; slot < slots; slot++) {
          const step = barStarts[bar] + beat * 12 + slot * spacing;
          const label = slot === 0 ? `beat ${beat + 1}` : grid === 8 ? `beat ${beat + 1} and` : grid === 12 ? `beat ${beat + 1}, triplet ${slot + 1}` : `beat ${beat + 1}, ${['e','and','a'][slot - 1] ?? `subdivision ${slot + 1}`}`;
          const hits = exercise.hits.filter(hit => hit.step === step);
          const content = hits.length ? hits.map(hit => `${hit.instrument}${hit.accent ? ', accent' : ''}`).join(' and ') : 'rest';
          events.push(`${label}: ${content}`);
        }
      }
      return `Bar ${bar + 1}, ${meters[bar]}: ${events.join('; ')}.`;
    }).join(' ');
  }
  const unitsPerBeat = exercise.subdivision / 4;
  const labelAt = (step: number) => {
    const within = step % unitsPerBeat;
    const beat = Math.floor(step / unitsPerBeat) + 1;
    if (within === 0) return `beat ${beat}`;
    if (exercise.subdivision === 8) return `beat ${beat} and`;
    if (exercise.subdivision === 12) return `beat ${beat}, triplet ${within + 1}`;
    if (exercise.subdivision === 20) return `beat ${beat}, quintuplet ${within + 1}`;
    if (exercise.subdivision === 28) return `beat ${beat}, septuplet ${within + 1}`;
    return `beat ${beat}, ${['','e','and','a'][within] ?? `subdivision ${within + 1}`}`;
  };
  const starts = sightBarStarts(exercise), meters = sightExerciseMeters(exercise);
  return Array.from({ length: exercise.settings.bars }, (_, bar) => {
    const events = Array.from({ length: sightBarSteps(exercise, bar) }, (_, localStep) => {
      const step = starts[bar] + localStep;
      const hits = exercise.hits.filter(hit => hit.step === step);
      const content = hits.length ? hits.map(hit => `${hit.instrument}${hit.velocityTarget !== undefined ? hit.velocityTarget <= 50 ? ', ghost stroke' : hit.velocityTarget >= 100 ? ', accented stroke' : ', normal stroke' : hit.accent ? ', accent' : ''}${hit.midiArticulationTarget ? `, ${hit.midiArticulationTarget.replaceAll('-', ' ')}` : ''}`).join(' and ') : 'rest';
      return `${labelAt(localStep)}: ${content}`;
    });
    return `Bar ${bar + 1}, ${meters[bar]}: ${events.join('; ')}.`;
  }).join(' ');
}
export function sightDuration(exercise: SightExercise) { return sightTimeAtBeat(exercise, sightTotalBeats(exercise)); }
export function scoreSightAttempt(exercise: SightExercise, attempts: SightHit[], requireSticking = false) {
  const expected = exercise.hits.flatMap(hit => {
    const bpm = sightBpmAtStep(exercise, hit.step);
    const spacing = hit.articulation === 'flam' ? Math.max(18, Math.min(55, 60000 / bpm * 0.14))
      : hit.articulation === 'drag' ? Math.max(14, Math.min(42, 60000 / bpm * 0.1))
        : hit.articulation === 'buzz' ? Math.max(12, Math.min(34, 60000 / bpm * 0.08)) : 0;
    const offsets = hit.articulation === 'flam' ? [-spacing, 0]
      : hit.articulation === 'drag' ? [-2 * spacing, -spacing, 0]
        : hit.articulation === 'buzz' ? [-3 * spacing, -2 * spacing, -spacing, 0] : [0];
    const targetAt = sightTimeAtStep(exercise, hit.step);
    const shift = Math.max(0, -(targetAt + Math.min(...offsets)));
    return offsets.map((offset, index) => ({ ...hit, at: targetAt + offset + shift, matched: false, rudimentStroke: offsets.length > 1, strokeIndex: index }));
  });
  const rated: RatedHit[] = [];
  for (const hit of [...attempts].sort((a, b) => a.atMs - b.atMs)) {
    const closest = findClosestExpected(hit.atMs, expected, hit.instrument);
    if (closest.index >= 0 && Math.abs(closest.offset) <= 100) {
      const target = expected[closest.index];
      if (requireSticking && target.sticking && target.sticking !== hit.sticking) {
        rated.push({ instrument: hit.instrument, rating: 'extra', offsetMs: null, atMs: hit.atMs, step: target.step, handTarget: target.sticking, handPlayed: hit.sticking });
        continue;
      }
      if (target.midiArticulationTarget && target.midiArticulationTarget !== hit.midiArticulation) {
        rated.push({ instrument: hit.instrument, rating: 'extra', offsetMs: null, atMs: hit.atMs, step: target.step, midiArticulation: hit.midiArticulation });
        continue;
      }
      target.matched = true;
      const bpm = sightBpmAtStep(exercise, target.step);
      rated.push({ instrument: hit.instrument, rating: classifyOffset(closest.offset), offsetMs: Math.round(closest.offset), atMs: hit.atMs, step: target.step, velocity: hit.velocity, velocityTarget: target.velocityTarget, accentTarget: target.accent, articulation: target.articulation, articulationSpacingMs: target.articulation === 'flam' ? Math.max(18, Math.min(55, 60000 / bpm * 0.14)) : target.articulation === 'drag' ? Math.max(14, Math.min(42, 60000 / bpm * 0.1)) : undefined, handTarget: target.sticking, handPlayed: hit.sticking, midiArticulation: hit.midiArticulation, midiArticulationTarget: target.midiArticulationTarget });
    } else rated.push({ instrument: hit.instrument, rating: 'extra', offsetMs: null, atMs: hit.atMs, step: Math.max(0, Math.min(sightTotalSteps(exercise) - 1, Math.floor(sightBeatAtTime(exercise, hit.atMs) * exercise.subdivision / 4))), midiArticulation: hit.midiArticulation });
  }
  for (const target of expected) if (!target.matched) rated.push({ instrument: target.instrument, rating: 'miss', offsetMs: null, step: target.step, atMs: target.at, articulation: target.articulation, handTarget: target.sticking, midiArticulationTarget: target.midiArticulationTarget });
  const offsets = rated.flatMap(hit => hit.offsetMs === null ? [] : [hit.offsetMs]);
  const meanOffsetMs = offsets.length ? Math.round(offsets.reduce((a, b) => a + b, 0) / offsets.length) : null;
  const timingSpreadMs = offsets.length && meanOffsetMs !== null ? Math.round(offsets.reduce((sum, value) => sum + Math.abs(value - meanOffsetMs), 0) / offsets.length) : null;
  const buckets: Record<string, { total: number; correct: number }> = {};
  const add = (name: string, correct: boolean) => { const row = buckets[name] ??= { total: 0, correct: 0 }; row.total++; if (correct) row.correct++; };
  const stepsPerBeat = exercise.subdivision / 4;
  const rhythmFor = (step: number) => {
    const withinBeat = step % stepsPerBeat;
    if (withinBeat === 0) return 'quarters';
    if (exercise.subdivision === 48 && exercise.beatSubdivisions) {
      const beat = Math.floor(step / 12), grid = exercise.beatSubdivisions[beat] ?? 16;
      return grid === 8 ? 'eighths' : grid === 12 ? 'triplets' : 'sixteenths';
    }
    if (exercise.subdivision === 12) return 'triplets';
    if (exercise.subdivision === 8) return 'eighths';
    if (exercise.subdivision === 20) return 'quintuplets';
    if (exercise.subdivision === 28) return 'septuplets';
    return withinBeat % 2 === 0 ? 'eighths' : 'sixteenths';
  };
  for (const target of exercise.hits) {
    const played = rated.find(hit => hit.step === target.step && hit.instrument === target.instrument && hit.rating !== 'miss' && hit.rating !== 'extra');
    const correct = !!played && (played.rating === 'great' || played.rating === 'good');
    add(rhythmFor(target.step), correct);
    if (target.step % stepsPerBeat !== 0) add('syncopation', correct);
  }
  const expectedSteps = new Set(exercise.hits.map(hit => hit.step));
  const extraSteps = new Set(rated.filter(hit => hit.rating === 'extra').map(hit => hit.step ?? -1));
  const restGrid: number[] = [];
  if (exercise.subdivision === 48 && exercise.beatSubdivisions) {
    exercise.beatSubdivisions.forEach((grid, beat) => { const slots = grid / 4, spacing = 48 / grid; for (let slot = 0; slot < slots; slot++) restGrid.push(beat * 12 + slot * spacing); });
  } else for (let step = 0; step < sightTotalSteps(exercise); step++) restGrid.push(step);
  for (const step of restGrid) if (!expectedSteps.has(step)) add('rests', !extraSteps.has(step));
  const fluency = Object.fromEntries(Object.entries(buckets).map(([key, value]) => [key, Math.round(value.correct * 100 / value.total)])) as SightFluency;
  const rudimentTargets = expected.filter(target => target.rudimentStroke || exercise.settings.rudimentFocus !== null);
  const rudimentMatched = rudimentTargets.filter(target => target.matched).length;
  const rudimentAccuracy = exercise.settings.rudimentFocus && rudimentTargets.length ? Math.round(rudimentMatched * 100 / rudimentTargets.length) : null;
  return { rated, fluency, summary: summarizeHits(rated, `sight-v1-${exercise.seed}`, 'Sight reading', exercise.settings.bpm), meanOffsetMs, timingSpreadMs, pulseRecovery: sightPulseRecovery(exercise, rated), dynamicAccuracy: sightDynamicAccuracy(exercise, rated), rudimentAccuracy, contextErrors: analyzeSightContextErrors(exercise, rated), earlyHits: offsets.filter(value => value < 0).length, lateHits: offsets.filter(value => value > 0).length };
}
export function createSightBarDrill(exercise: SightExercise, bar: number): SightExercise {
  const sourceBar = Math.max(0, Math.min(exercise.settings.bars - 1, Math.floor(bar)));
  const starts = sightBarStarts(exercise), sourceStart = starts[sourceBar], barSteps = sightBarSteps(exercise, sourceBar), meter = sightExerciseMeters(exercise)[sourceBar];
  const sourceHits = exercise.hits.filter(hit => hit.step >= sourceStart && hit.step < sourceStart + barSteps)
    .map(hit => ({ ...hit, step: hit.step - sourceStart }));
  const hits = [...sourceHits, ...sourceHits.map(hit => ({ ...hit, step: hit.step + barSteps }))]
    .sort((a, b) => a.step - b.step || sightVoiceOrder(a.instrument) - sightVoiceOrder(b.instrument));
  const settings = normalizeSightSettings({ ...exercise.settings, meter, mixedMeters: false, mixedSubdivisions: !!exercise.beatSubdivisions, bars: 2 });
  const beatStarts = sightBarBeatStarts(exercise), sourceBeatStart = Math.round(beatStarts[sourceBar]), beats = Math.round(sightMeterBeats(meter));
  const beatSubdivisions = exercise.beatSubdivisions ? [...exercise.beatSubdivisions.slice(sourceBeatStart, sourceBeatStart + beats), ...exercise.beatSubdivisions.slice(sourceBeatStart, sourceBeatStart + beats)] : undefined;
  return { ...exercise, version: sightExerciseVersion(settings), settings, beatSubdivisions, barMeters: [meter, meter], beatsPerBar: sightMeterBeats(meter), stepsPerBar: barSteps, hits };
}
export function createSightRangeDrill(exercise: SightExercise, startBar: number, endBar: number, repeats = 2): SightExercise {
  const start = Math.max(0, Math.min(exercise.settings.bars - 1, Math.floor(startBar)));
  const count = Math.max(2, Math.min(4, Math.floor(repeats)));
  const maxRangeBars = Math.floor(80 / count);
  const end = Math.max(start, Math.min(exercise.settings.bars - 1, start + maxRangeBars - 1, Math.floor(endBar)));
  const rangeBars = end - start + 1;
  const bars = rangeBars * count;
  const starts = sightBarStarts(exercise), sourceOffset = starts[start], rangeEnd = starts[end + 1] ?? sightTotalSteps(exercise);
  const rangeSteps = rangeEnd - sourceOffset, sourceMeters = sightExerciseMeters(exercise).slice(start, end + 1);
  const sourceHits = exercise.hits.filter(hit => hit.step >= sourceOffset && hit.step < sourceOffset + rangeSteps).map(hit => ({ ...hit, step: hit.step - sourceOffset }));
  const hits = Array.from({ length: count }, (_, repeat) => sourceHits.map(hit => ({ ...hit, step: hit.step + repeat * rangeSteps }))).flat()
    .sort((a, b) => a.step - b.step || sightVoiceOrder(a.instrument) - sightVoiceOrder(b.instrument));
  const barMeters = Array.from({ length: count }, () => sourceMeters).flat();
  const settings = normalizeSightSettings({ ...exercise.settings, meter: barMeters[0], mixedMeters: new Set(barMeters).size > 1, mixedSubdivisions: !!exercise.beatSubdivisions && new Set(barMeters).size === 1, bars });
  const beatStarts = sightBarBeatStarts(exercise), sourceBeatStart = Math.round(beatStarts[start]), sourceBeatEnd = Math.round((beatStarts[end] ?? 0) + sightMeterBeats(sightExerciseMeters(exercise)[end]));
  const sourceBeatSubdivisions = exercise.beatSubdivisions?.slice(sourceBeatStart, sourceBeatEnd);
  const beatSubdivisions = sourceBeatSubdivisions ? Array.from({ length: count }, () => sourceBeatSubdivisions).flat() : undefined;
  return { ...exercise, version: sightExerciseVersion(settings), settings, beatSubdivisions, barMeters, beatsPerBar: sightMeterBeats(barMeters[0]), stepsPerBar: Math.round(sightMeterBeats(barMeters[0]) * exercise.subdivision / 4), hits };
}
export function weakestSightBar(exercise: SightExercise, rated: RatedHit[]) {
  let weakest = 0, worst = -1;
  for (let bar = 0; bar < exercise.settings.bars; bar++) {
    const errors = rated.filter(hit => sightStepBar(exercise, hit.step ?? 0) === bar && (hit.rating === 'miss' || hit.rating === 'extra')).length;
    if (errors > worst) { worst = errors; weakest = bar; }
  }
  return weakest;
}
export const SIGHT_LEARNING_PATH: Array<{ title: string; settings: Pick<SightSettings, 'level' | 'meter' | 'focusRhythm'> }> = [
  { title: 'Steady quarter notes', settings: { level: 'Beginner', meter: '4/4', focusRhythm: 'quarters' } },
  { title: 'Eighth-note pulse', settings: { level: 'Beginner', meter: '4/4', focusRhythm: 'eighths' } },
  { title: 'Three-beat measures', settings: { level: 'Intermediate', meter: '3/4', focusRhythm: 'eighths' } },
  { title: 'Sixteenth-note reading', settings: { level: 'Intermediate', meter: '4/4', focusRhythm: 'sixteenths' } },
  { title: 'Compound eighth grouping', settings: { level: 'Intermediate', meter: '6/8', focusRhythm: 'eighths' } },
  { title: 'Five-quarter grouping', settings: { level: 'Advanced', meter: '5/4', focusRhythm: 'sixteenths' } },
  { title: 'Seven-eighth grouping', settings: { level: 'Advanced', meter: '7/8', focusRhythm: 'sixteenths' } },
];
export function nextSightLearningPathStep(history: SightAttempt[]) {
  return SIGHT_LEARNING_PATH.findIndex(step => !history.some(row => row.classification === 'reading' && row.accuracy >= 80 && row.settings.level === step.settings.level && row.settings.meter === step.settings.meter && row.settings.focusRhythm === step.settings.focusRhythm));
}
export function sightClassification(attempted: boolean, assisted: boolean): SightAttempt['classification'] { return assisted ? 'assisted' : attempted ? 'practice' : 'reading'; }
export type SightGoal = { level: Level; meter: SightSettings['meter']; bpm: number; focusRhythm: SightRhythmFocus; accuracy: number; targetReads: number };
export type SightReadingCloudData = { attempts: SightAttempt[]; templates: SightCustomTemplate[]; goal?: SightGoal };
export type SightErrorFocus = SightRhythmFocus | 'syncopation' | 'rests';
export function sightSupportedRhythms(level: Level, meter: SightSettings['meter']): SightRhythmFocus[] {
  return ['quarters', 'eighths', ...(level !== 'Beginner' ? ['sixteenths' as const] : []), ...(level === 'Advanced' && sightMeterDenominator(meter) === 4 ? ['triplets' as const, 'quintuplets' as const, 'septuplets' as const] : [])];
}
export function sightVarietySummary(history: readonly SightAttempt[]) {
  const recent = history.filter(row => row.classification === 'reading').slice(-100);
  return { attempts: recent.length, uniquePhrases: new Set(recent.map(row => row.fingerprint ?? `${row.settings.meter}|${row.settings.focusRhythm}|${row.settings.style}|${row.seed}`)).size, meters: new Set(recent.map(row => row.settings.meter)).size, rhythmSettings: new Set(recent.map(row => `${row.settings.meter}|${row.settings.focusRhythm}`)).size, styles: new Set(recent.map(row => row.settings.style)).size };
}
/** Chooses the least-practiced supported meter/rhythm pair for deliberate coverage. */
export function leastPracticedSightSettings(current: SightSettings, history: readonly SightAttempt[]): SightSettings {
  const candidates = sightMeters(current.level).flatMap(meter => sightSupportedRhythms(current.level, meter).map(focusRhythm => normalizeSightSettings({ ...current, meter, focusRhythm, focusVoice: 'mixed', style: 'varied', density: 'light' })));
  const ranked = candidates.map(settings => {
    const matches = history.filter(row => row.classification === 'reading' && row.settings.level === settings.level && row.settings.meter === settings.meter && row.settings.focusRhythm === settings.focusRhythm);
    return { settings, count: matches.length, last: matches.at(-1)?.playedAt ?? '' };
  }).sort((a, b) => a.count - b.count || a.last.localeCompare(b.last));
  return ranked.find(row => row.settings.meter !== current.meter || row.settings.focusRhythm !== current.focusRhythm)?.settings ?? ranked[0]?.settings ?? current;
}
/** Builds a five-phrase route from an easier warm-up to a goal, with a review stop. */
export function buildSightGoalPath(goal: SightGoal, history: readonly SightAttempt[]): SightSettings[] {
  const target = normalizeSightSettings({ ...DEFAULT_SIGHT_SETTINGS, level: goal.level, meter: goal.meter, bpm: goal.bpm, focusRhythm: goal.focusRhythm, style: 'varied', density: 'balanced' });
  const rhythms = sightSupportedRhythms(target.level, target.meter);
  const targetIndex = rhythms.indexOf(target.focusRhythm);
  const easierRhythm = rhythms[Math.max(0, targetIndex - 1)] ?? 'quarters';
  const reviewGroups = new Map<string, { settings: SightSettings; rows: SightAttempt[]; last: string }>();
  for (const row of history.filter(item => item.classification === 'reading' && item.settings.level === goal.level)) {
    const key = `${row.settings.meter}|${row.settings.focusRhythm}`;
    const group = reviewGroups.get(key) ?? { settings: row.settings, rows: [], last: '' };
    group.rows.push(row); group.last = row.playedAt; reviewGroups.set(key, group);
  }
  const review = [...reviewGroups.values()].map(group => ({ ...group, average: group.rows.reduce((sum, row) => sum + row.accuracy, 0) / group.rows.length }))
    .filter(group => group.settings.meter !== target.meter || group.settings.focusRhythm !== target.focusRhythm)
    .sort((a, b) => a.average - b.average || a.last.localeCompare(b.last))[0];
  const reviewSettings = review?.settings ?? normalizeSightSettings({ ...target, bpm: Math.max(40, target.bpm - 5), focusRhythm: easierRhythm, density: 'light' });
  const path = [
    normalizeSightSettings({ ...target, bpm: Math.max(40, target.bpm - 15), focusRhythm: easierRhythm, density: 'light' }),
    normalizeSightSettings({ ...target, bpm: Math.max(40, target.bpm - 10), density: 'light' }),
    normalizeSightSettings({ ...reviewSettings, bpm: Math.min(reviewSettings.bpm, target.bpm), bars: 2, style: 'varied', density: 'light' }),
    target,
    normalizeSightSettings({ ...target, bpm: target.bpm < 200 ? target.bpm + 5 : target.bpm, density: 'dense' }),
  ];
  return path;
}
/** Turns the most common miss/extra into a short, easier two-bar phrase drill. */
export function createSightErrorDrill(exercise: SightExercise, rated: RatedHit[], seed: number, previous: string[] = [], history: readonly SightAttempt[] = []): { exercise: SightExercise; focus: SightErrorFocus; voice: Instrument | 'mixed'; context: SightContextError['context'] | null } {
  const errors = rated.filter(hit => (hit.rating === 'miss' || hit.rating === 'extra') && hit.step !== undefined);
  const stepsPerBeat = exercise.subdivision / 4;
  const rhythmAt = (step: number): SightRhythmFocus => {
    const within = step % stepsPerBeat;
    if (within === 0) return 'quarters';
    if (exercise.subdivision === 12) return 'triplets';
    if (exercise.subdivision === 20) return 'quintuplets';
    if (exercise.subdivision === 28) return 'septuplets';
    if (exercise.subdivision === 8) return 'eighths';
    return within % 2 === 0 ? 'eighths' : 'sixteenths';
  };
  const counts = new Map<SightErrorFocus, number>();
  for (const error of errors) {
    const step = error.step ?? 0;
    const expectedHere = exercise.hits.some(hit => hit.step === step);
    const focus: SightErrorFocus = error.rating === 'extra' && !expectedHere ? 'rests' : step % stepsPerBeat !== 0 ? 'syncopation' : rhythmAt(step);
    counts.set(focus, (counts.get(focus) ?? 0) + 1);
  }
  let focus = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'mixed';
  const recentReadings = history.filter(row => row.classification === 'reading' && row.settings.level === exercise.settings.level && row.settings.meter === exercise.settings.meter).slice(-5);
  if (recentReadings.length >= 2) {
    const recurrent = (['quarters','eighths','sixteenths','triplets','quintuplets','septuplets','syncopation','rests'] as const).map(name => {
      const values = recentReadings.flatMap(row => row.fluency?.[name] === undefined ? [] : [row.fluency[name]!]);
      return { name, count: values.length, average: values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 101 };
    }).filter(row => row.count >= 2 && row.average <= 80).sort((a, b) => a.average - b.average)[0];
    if (recurrent) focus = recurrent.name;
  }
  const voiceCounts = new Map<Instrument, number>();
  for (const error of errors) if (isSightVoice(error.instrument)) voiceCounts.set(error.instrument, (voiceCounts.get(error.instrument) ?? 0) + 1);
  const voice = [...voiceCounts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'mixed';
  const contextCounts = new Map<SightContextError['context'], number>();
  for (const row of analyzeSightContextErrors(exercise, rated)) contextCounts.set(row.context, row.count);
  for (const row of history.filter(item => item.classification === 'reading' && item.settings.level === exercise.settings.level && item.settings.meter === exercise.settings.meter).slice(-5).flatMap(item => item.contextErrors ?? [])) {
    contextCounts.set(row.context, (contextCounts.get(row.context) ?? 0) + row.count);
  }
  const context = [...contextCounts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  if (context === 'after-rest') focus = 'rests';
  else if (context === 'offbeat' || context === 'barline-entry' || context === 'group-entry') focus = 'syncopation';
  const supported = sightSupportedRhythms(exercise.settings.level, exercise.settings.meter);
  const rhythm = supported.includes(focus as SightRhythmFocus) ? focus as SightRhythmFocus : 'mixed';
  const useFunk = focus === 'syncopation' && exercise.settings.level !== 'Beginner' && exercise.settings.meter !== '7/8';
  const settings = normalizeSightSettings({ ...exercise.settings, bars: 2, bpm: Math.max(40, exercise.settings.bpm - 10), focusRhythm: rhythm, focusVoice: voice, style: useFunk ? 'funk' : 'varied', density: 'light' });
  return { exercise: generateFreshSightExercise(settings, seed, previous), focus, voice, context };
}
export const SIGHT_GOAL_KEY = 'drum-hero:sight-reading-goal:v1';
export function parseSightGoal(raw: string | null): SightGoal | null {
  try {
    const value = JSON.parse(raw ?? 'null');
    if (!value || !['Beginner', 'Intermediate', 'Advanced'].includes(value.level) || !['2/4','3/4','4/4','5/4','6/8','7/8','9/8','12/8'].includes(value.meter) || !Number.isInteger(value.bpm) || value.bpm < 40 || value.bpm > 200 || !['mixed', 'quarters', 'eighths', 'sixteenths', 'triplets', 'quintuplets', 'septuplets'].includes(value.focusRhythm) || !Number.isInteger(value.accuracy) || value.accuracy < 50 || value.accuracy > 100 || !Number.isInteger(value.targetReads) || value.targetReads < 1 || value.targetReads > 20) return null;
    if (!sightMeters(value.level).includes(value.meter) || normalizeSightSettings({ ...DEFAULT_SIGHT_SETTINGS, ...value }).focusRhythm !== value.focusRhythm) return null;
    return value as SightGoal;
  } catch { return null; }
}
export function matchingSightGoalAttempts(history: SightAttempt[], goal: SightGoal) {
  return history.filter(row => row.classification === 'reading' && row.accuracy >= goal.accuracy && row.settings.level === goal.level && row.settings.meter === goal.meter && row.settings.bpm === goal.bpm && row.settings.focusRhythm === goal.focusRhythm);
}
export function sightReviewIntervalDays(rows: readonly SightAttempt[]): number {
  const attempts = [...rows].filter(row => row.classification === 'reading').sort((a, b) => a.playedAt.localeCompare(b.playedAt));
  const latest = attempts.at(-1);
  if (!latest) return 1;
  const last = attempts.slice(-3);
  const average = last.reduce((sum, row) => sum + row.accuracy, 0) / last.length;
  let days = average < 55 ? 1 : average < 70 ? 2 : average < 80 ? 4 : average < 90 ? 7 : 10;
  const strongStreak = [...attempts].reverse().slice(0, 3).filter(row => row.accuracy >= 90).length;
  if (strongStreak >= 2) days = Math.min(30, days * (strongStreak >= 3 ? 3 : 2));
  const confidenceMismatch = latest.confidence == null ? 0 : latest.confidence * 20 - latest.accuracy;
  if (confidenceMismatch >= 20) days = Math.max(1, Math.floor(days / 2));
  return days;
}
export type SightDueReview = { settings: SightSettings; source: SightInput; lastPlayedAt: string; averageAccuracy: number; intervalDays: number };
export function dueSightReviews(history: SightAttempt[], source?: SightInput, now = Date.now()): SightDueReview[] {
  const dueReviews = new Map<string, { settings: SightSettings; source: SightInput; rows: SightAttempt[] }>();
  for (const row of history.filter(item => item.classification === 'reading' && (!source || item.source === source))) {
    const key = `${row.settings.level}|${row.settings.bpm}|${row.settings.meter}|${row.settings.focusRhythm}|${row.source}`;
    const group = dueReviews.get(key) ?? { settings: row.settings, source: row.source, rows: [] };
    group.rows.push(row); dueReviews.set(key, group);
  }
  return [...dueReviews.values()].map(group => {
    const rows = [...group.rows].sort((a, b) => a.playedAt.localeCompare(b.playedAt));
    const recent = rows.slice(-3);
    return { settings: group.settings, source: group.source, lastPlayedAt: rows.at(-1)!.playedAt,
      averageAccuracy: recent.reduce((sum, row) => sum + row.accuracy, 0) / recent.length,
      intervalDays: sightReviewIntervalDays(rows) };
  }).filter(group => now - Date.parse(group.lastPlayedAt) >= group.intervalDays * 24 * 60 * 60 * 1000)
    .sort((a, b) => a.averageAccuracy - b.averageAccuracy || Date.parse(a.lastPlayedAt) - Date.parse(b.lastPlayedAt));
}
export function recommendSightSettings(history: SightAttempt[], settings: SightSettings, source?: SightAttempt['source'], now = Date.now()): { settings: SightSettings; reason: string } | null {
  const overdue = dueSightReviews(history, source, now)[0];
  if (overdue) return { settings: normalizeSightSettings({ ...overdue.settings, bars: 2, style: 'varied', density: 'light' }), reason: `Spaced review: ${overdue.settings.level} ${overdue.settings.meter} ${overdue.settings.focusRhythm} is due after ${overdue.intervalDays} day${overdue.intervalDays === 1 ? '' : 's'} at ${overdue.settings.bpm} BPM on ${overdue.source}; recent accuracy was ${Math.round(overdue.averageAccuracy)}%.` };
  const recent = history.filter(row => row.classification === 'reading' && row.settings.level === settings.level && row.settings.bpm === settings.bpm && row.settings.bars === settings.bars && row.settings.meter === settings.meter && row.settings.triplets === settings.triplets && row.settings.snareOnly === settings.snareOnly && row.settings.focusRhythm === settings.focusRhythm && row.settings.focusVoice === settings.focusVoice && row.settings.style === settings.style && (!source || row.source === source)).slice(-3);
  if (recent.length < 3) return null;
  const average = Math.round(recent.reduce((sum, row) => sum + row.accuracy, 0) / recent.length);
  if (average >= 88 && settings.bpm < 200) return { settings: normalizeSightSettings({ ...settings, bpm: Math.min(200, settings.bpm + 5) }), reason: `Your last three first readings averaged ${average}% at this setting.` };
  if (average >= 88 && settings.level === 'Beginner') return settings.focusRhythm !== 'eighths'
    ? { settings: normalizeSightSettings({ ...settings, focusRhythm: 'eighths' }), reason: `Your last three first readings averaged ${average}%; try a denser rhythm next.` }
    : { settings: normalizeSightSettings({ ...settings, level: 'Intermediate' }), reason: `Your last three first readings averaged ${average}%; try the next level.` };
  if (average >= 88 && settings.level === 'Intermediate') return { settings: normalizeSightSettings({ ...settings, level: 'Advanced' }), reason: `Your last three first readings averaged ${average}%; try the next level.` };
  if (average >= 88 && settings.level === 'Advanced' && sightMeterDenominator(settings.meter) === 4) {
    const rhythmOrder: SightRhythmFocus[] = ['quarters', 'eighths', 'sixteenths', 'triplets', 'quintuplets', 'septuplets'];
    const currentIndex = rhythmOrder.indexOf(settings.focusRhythm);
    const nextRhythm = currentIndex < 0 ? 'triplets' : rhythmOrder[currentIndex + 1];
    if (nextRhythm) return { settings: normalizeSightSettings({ ...settings, focusRhythm: nextRhythm }), reason: `Your last three first readings averaged ${average}%; try ${nextRhythm} for a denser challenge.` };
  }
  if (average < 65) {
    const simplerRhythm: SightRhythmFocus | null = settings.focusRhythm === 'mixed' ? settings.level === 'Beginner' ? 'quarters' : 'eighths' : ['sixteenths', 'triplets', 'quintuplets', 'septuplets'].includes(settings.focusRhythm) ? 'eighths' : settings.focusRhythm === 'eighths' ? 'quarters' : null;
    if (simplerRhythm && simplerRhythm !== settings.focusRhythm) return { settings: normalizeSightSettings({ ...settings, focusRhythm: simplerRhythm }), reason: `Your last three first readings averaged ${average}%; simplify the rhythm before raising tempo.` };
    if (settings.bpm > 40) return { settings: normalizeSightSettings({ ...settings, bpm: Math.max(40, settings.bpm - 5) }), reason: `Your last three first readings averaged ${average}%; a slower tempo may help.` };
  }
  return null;
}
export function parseSightHistory(raw: string | null): SightAttempt[] {
  try {
    const data = JSON.parse(raw ?? 'null');
    if (data?.version !== 1 || !Array.isArray(data.attempts)) return [];
    return data.attempts.filter((item: SightAttempt) => {
    if (!item || typeof item.id !== 'string' || item.id.length > 100 || typeof item.playedAt !== 'string' || !Number.isFinite(Date.parse(item.playedAt)) || ![1, 2, 3, 4, 5, 6, 7, 8].includes(item.version) || !Number.isInteger(item.seed) || item.seed < 0 || item.seed > 0xffffffff || !item.settings || !['keyboard','touch','midi','audio-voices'].includes(item.source) || typeof item.inputProfile !== 'string' || item.inputProfile.length > 200 || !['reading','practice','assisted'].includes(item.classification) || (item.targetPlayback !== undefined && typeof item.targetPlayback !== 'boolean') || (item.targetPlayback === true && item.classification !== 'assisted') || ![item.score,item.accuracy].every(n => Number.isFinite(n) && n >= 0 && n <= 100) || (item.dynamicAccuracy !== undefined && !(item.dynamicAccuracy === null || Number.isInteger(item.dynamicAccuracy) && item.dynamicAccuracy >= 0 && item.dynamicAccuracy <= 100)) || (item.rudimentAccuracy !== undefined && !(item.rudimentAccuracy === null || Number.isInteger(item.rudimentAccuracy) && item.rudimentAccuracy >= 0 && item.rudimentAccuracy <= 100)) || (item.contextErrors !== undefined && (!Array.isArray(item.contextErrors) || item.contextErrors.length > 5 || item.contextErrors.some(row => !row || !['after-rest','barline-entry','group-entry','offbeat','voice-change'].includes(row.context) || !Number.isInteger(row.count) || row.count < 0 || row.count > 100000))) || !(item.meanOffsetMs === null || (Number.isFinite(item.meanOffsetMs) && Math.abs(item.meanOffsetMs) <= 100)) || (item.timingSpreadMs !== undefined && !(item.timingSpreadMs === null || Number.isFinite(item.timingSpreadMs) && item.timingSpreadMs >= 0 && item.timingSpreadMs <= 100)) || (item.pulseRecovery !== undefined && !(item.pulseRecovery === null || Number.isInteger(item.pulseRecovery) && item.pulseRecovery >= 0 && item.pulseRecovery <= 100)) || (item.confidence !== undefined && !(item.confidence === null || Number.isInteger(item.confidence) && item.confidence >= 1 && item.confidence <= 5)) || (item.inputCalibrated !== undefined && typeof item.inputCalibrated !== 'boolean') || (item.inputCalibrationAt !== undefined && !(item.inputCalibrationAt === null || typeof item.inputCalibrationAt === 'string' && Number.isFinite(Date.parse(item.inputCalibrationAt)))) || (item.inputCalibrationSpreadMs !== undefined && !(item.inputCalibrationSpreadMs === null || Number.isFinite(item.inputCalibrationSpreadMs) && item.inputCalibrationSpreadMs >= 0 && item.inputCalibrationSpreadMs <= 240)) || (item.inputTimingCorrectionMs !== undefined && (!Number.isFinite(item.inputTimingCorrectionMs) || Math.abs(item.inputTimingCorrectionMs) > 250)) || (item.earlyHits !== undefined && (!Number.isInteger(item.earlyHits) || item.earlyHits < 0 || item.earlyHits > 100000)) || (item.lateHits !== undefined && (!Number.isInteger(item.lateHits) || item.lateHits < 0 || item.lateHits > 100000)) || (item.fingerprint !== undefined && (typeof item.fingerprint !== 'string' || item.fingerprint.length > 20000)) || ![item.misses,item.extras].every(n => Number.isInteger(n) && n >= 0 && n <= 100000) || (item.fluency !== undefined && (!item.fluency || typeof item.fluency !== 'object' || Object.entries(item.fluency).some(([key, value]) => !['quarters','eighths','sixteenths','triplets','quintuplets','septuplets','syncopation','rests'].includes(key) || !Number.isInteger(value) || value < 0 || value > 100))) || (item.voiceScores !== undefined && (!item.voiceScores || typeof item.voiceScores !== 'object' || Object.entries(item.voiceScores).some(([key, value]) => !SIGHT_VOICES.includes(key as Instrument) || typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 100))) || (item.sourceLabel !== undefined && (typeof item.sourceLabel !== 'string' || item.sourceLabel.length > 160)) || (item.previewSeconds !== undefined && ![0,5,10].includes(item.previewSeconds)) || (item.countInBars !== undefined && ![0,1,2].includes(item.countInBars)) || (item.assignmentTitle !== undefined && (typeof item.assignmentTitle !== 'string' || item.assignmentTitle.length > 80)) || (item.assignmentDueDate !== undefined && (typeof item.assignmentDueDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(item.assignmentDueDate))) || (item.assignmentMinimumAccuracy !== undefined && (!Number.isInteger(item.assignmentMinimumAccuracy) || item.assignmentMinimumAccuracy < 50 || item.assignmentMinimumAccuracy > 100))) return false;
      const normalized = normalizeSightSettings(item.settings);
      return Object.keys(item.settings).every(key => key in normalized) && Object.entries(normalized).every(([key, value]) => item.settings[key as keyof SightSettings] === value || item.settings[key as keyof SightSettings] === undefined && (value === DEFAULT_SIGHT_SETTINGS[key as keyof SightSettings] || key === 'rudimentFocus' && value === null)) && (!normalized.mixedMeters || item.version >= 2) && (!normalized.articulationFocus || item.version >= 3) && (!normalized.dynamicsFocus || item.version >= 4) && (!normalized.rudimentFocus || item.version >= 5) && (!normalized.mixedSubdivisions || item.version >= 6) && (normalized.focusRhythm !== 'quintuplets' || item.version === 7) && (normalized.focusRhythm !== 'septuplets' || item.version === 8) && (item.version !== 7 || normalized.focusRhythm === 'quintuplets') && (item.version !== 8 || normalized.focusRhythm === 'septuplets') && (normalized.dynamicsFocus || item.version < 4 || item.dynamicAccuracy === undefined) && (normalized.rudimentFocus || item.version < 5 || item.rudimentAccuracy === undefined);
    }).map((row: SightAttempt) => ({ ...row, settings: normalizeSightSettings(row.settings) })).slice(-100);
  } catch { return []; }
}
export function mergeSightAttempts(...histories: readonly SightAttempt[][]): SightAttempt[] {
  const byId = new Map<string, SightAttempt>();
  for (const history of histories) for (const attempt of history) byId.set(attempt.id, attempt);
  return [...byId.values()].sort((a, b) => a.playedAt.localeCompare(b.playedAt)).slice(-100);
}
export function sightNotationBars(exercise: SightExercise, showSticking = false): ArrangementBar[] {
  const notationHits = showSticking ? assignSightSticking(exercise.hits) : exercise.hits;
  const starts = sightBarStarts(exercise), meters = sightExerciseMeters(exercise), beatStarts = sightBarBeatStarts(exercise);
  return Array.from({ length: exercise.settings.bars }, (_, index) => {
    const start = starts[index], steps = sightBarSteps(exercise, index), meter = meters[index], beats = sightMeterBeats(meter);
    const beatRhythmGrid = exercise.beatSubdivisions?.slice(Math.round(beatStarts[index]), Math.round(beatStarts[index] + beats));
    return { index, number: index + 1, sectionId: 'sight', sectionName: exercise.sourceLabel ?? 'Sight reading', sectionKind: 'other', sectionRepeat: 0, sectionBar: index, sectionBars: exercise.settings.bars, partId: 'sight', partName: exercise.sourceLabel ?? 'Reading exercise', meter: `${meter} (${sightMeterGrouping(meter)})`, bpm: sightBarBpm(exercise, index), subdivision: exercise.subdivision, beatRhythmGrid, partBeats: beats, beats, measureBeats: beats, partBeatOffset: 0, hits: notationHits.filter(h => h.step >= start && h.step < start + steps).map(h => { const local = h.step - start; return { beat: local * 4 / exercise.subdivision, fraction: local / steps, step: local, sourceSubdivision: h.sightSubdivision, instrument: h.instrument, accent: !!h.accent, velocity: h.velocityTarget ?? (h.accent ? 110 : 85), ghost: h.velocityTarget !== undefined ? h.velocityTarget <= 50 : false, sticking: h.sticking, articulation: h.articulation, notationCue: h.midiArticulationTarget }; }) };
  });
}
