import { lessons } from "./curriculum";
import { localDateKey } from "./progress";
import { parseDailyPracticeSession, pauseDailyPracticeSession, type DailyPracticeSession } from "./daily-practice-session";
import { parseWeeklyGoal, type WeeklyGoal } from "./weekly-practice-goal";
import { normalizeSong, type DrumSong } from "./song-library";
import { parseCustomGrooves } from "./custom-grooves";
import { parsePortableEarHistory, type EarResult } from "./ear-training";
import { parseSightGoal, parseSightHistory, parseSightTemplates, type SightAttempt, type SightCustomTemplate, type SightGoal } from "./sight-reading";
import type { Groove } from "./types";
import type { ProgressState, SessionResult } from "./types";
import { parseTrainerPortableCoachFeedback, parseTrainerPortableCueSequences, parseTrainerPortableRounds, parseTrainerPortableRoutine, type TrainerPortableData } from "./trainer";

export const PROGRESS_TRANSFER_FORMAT = "drum-hero-learning-archive-v1";
export const LEGACY_PROGRESS_TRANSFER_FORMAT = "drum-hero-progress-transfer-v1";
export const PROGRESS_TRANSFER_MAX_BYTES = 32 * 1024 * 1024;

export type PortableLessonCompletion = { id: string; completedAt?: string };
export type PortableLearningPattern = {
  id: string;
  name: string;
  level?: string;
  description?: string;
  beats: number;
  subdivision: number;
  defaultBpm: number;
  meter: string;
  hits: Array<{ step: number; instrument: string; accent?: boolean }>;
  feel?: string;
  bars?: number;
  style?: string;
  complexity?: number;
  grouping?: number[];
  tradition?: string;
  traditionNote?: string;
  traditionSource?: string;
};
export type PortableEarTrainingPack = { id: string; name: string; createdAt?: string; items: PortableLearningPattern[] };
export type PortableBarSetlist = {
  id: string;
  name: string;
  createdAt?: string;
  updatedAt?: string;
  notes?: string;
  entries: Array<{ id: string; songId: string; sectionId: string; partId: string; bar: number; bpm: number; repetitions: number; breakSeconds?: number; countInBeats?: number; note?: string }>;
};
export type PortableProgressTransfer = {
  application: "Drum Hero";
  format: typeof PROGRESS_TRANSFER_FORMAT | typeof LEGACY_PROGRESS_TRANSFER_FORMAT;
  version: 1;
  exportedAt: string;
  completedLessons: PortableLessonCompletion[];
  practiceSessions: SessionResult[];
  bestScores: Record<string, number>;
  preferredBpm: number;
  guidedPracticeSession?: DailyPracticeSession;
  weeklyGoal?: WeeklyGoal;
  personalSongs?: DrumSong[];
  customGrooves?: Groove[];
  trainerPractice?: TrainerPortableData;
  earTraining?: EarResult[];
  earTrainingPacks?: PortableEarTrainingPack[];
  setlists?: PortableBarSetlist[];
  sightReading?: { attempts: SightAttempt[]; goal?: SightGoal; templates?: SightCustomTemplate[] };
};

export type ProgressTransferMerge = {
  progress: ProgressState;
  addedLessons: number;
  addedSessions: number;
  ignoredLessons: number;
};

const isDate = (value: unknown): value is string => typeof value === "string" && value.length <= 40 && Number.isFinite(Date.parse(value));

export function createProgressTransfer(
  progress: ProgressState,
  exportedAt = new Date().toISOString(),
  extras: { guidedPracticeSession?: DailyPracticeSession | null; weeklyGoal?: WeeklyGoal; personalSongs?: DrumSong[]; customGrooves?: Groove[]; trainerPractice?: TrainerPortableData; earTraining?: EarResult[]; earTrainingPacks?: PortableEarTrainingPack[]; setlists?: PortableBarSetlist[]; sightReading?: PortableProgressTransfer["sightReading"] } = {}
): PortableProgressTransfer {
  const transfer: PortableProgressTransfer = {
    application: "Drum Hero",
    format: PROGRESS_TRANSFER_FORMAT,
    version: 1,
    exportedAt,
    completedLessons: progress.completedLessons.map((id) => ({ id, completedAt: progress.lessonCompletedAt?.[id] })),
    practiceSessions: progress.sessions.slice(0, 50),
    bestScores: progress.bestScores,
    preferredBpm: progress.settings.preferredBpm
  };
  if (extras.guidedPracticeSession) transfer.guidedPracticeSession = pauseDailyPracticeSession(extras.guidedPracticeSession);
  if (extras.weeklyGoal) transfer.weeklyGoal = extras.weeklyGoal;
  if (extras.personalSongs?.length) transfer.personalSongs = extras.personalSongs.filter(song => song.bundled !== true).slice(0, 200);
  if (extras.customGrooves?.length) transfer.customGrooves = extras.customGrooves.slice(0, 100);
  if (extras.trainerPractice) transfer.trainerPractice = extras.trainerPractice;
  if (extras.earTraining?.length) transfer.earTraining = extras.earTraining.slice(-100);
  if (extras.earTrainingPacks?.length) transfer.earTrainingPacks = extras.earTrainingPacks.slice(-100);
  if (extras.setlists?.length) transfer.setlists = extras.setlists.slice(-100);
  if (extras.sightReading) transfer.sightReading = { attempts: extras.sightReading.attempts.slice(-100), ...(extras.sightReading.goal ? { goal: extras.sightReading.goal } : {}), ...(extras.sightReading.templates?.length ? { templates: extras.sightReading.templates.slice(-40) } : {}) };
  return transfer;
}

export function parseProgressTransfer(raw: string): PortableProgressTransfer {
  if (new TextEncoder().encode(raw).byteLength > PROGRESS_TRANSFER_MAX_BYTES) throw new Error("This learning archive is larger than 32 MB.");
  let input: unknown;
  try { input = JSON.parse(raw); } catch { throw new Error("This file is not a valid Drum Hero learning archive."); }
  if (!input || typeof input !== "object") throw new Error("This file is not a valid Drum Hero learning archive.");
  const value = input as Partial<PortableProgressTransfer>;
  if (value.application !== "Drum Hero" || (value.format !== PROGRESS_TRANSFER_FORMAT && value.format !== LEGACY_PROGRESS_TRANSFER_FORMAT) || value.version !== 1 || !isDate(value.exportedAt)) {
    throw new Error("This file is not a supported Drum Hero learning archive.");
  }
  if (!Number.isInteger(value.preferredBpm) || value.preferredBpm! < 40 || value.preferredBpm! > 200 ||
      !Array.isArray(value.completedLessons) || value.completedLessons.length > 100 ||
      !Array.isArray(value.practiceSessions) || value.practiceSessions.length > 100 ||
      !value.bestScores || typeof value.bestScores !== "object" || Array.isArray(value.bestScores) || Object.keys(value.bestScores).length > 256 ||
      !Object.entries(value.bestScores).every(([id, score]) => id.length > 0 && id.length <= 160 && Number.isInteger(score) && score >= 0 && score <= 100)) {
    throw new Error("The learning archive has invalid or unsupported data.");
  }
  const lessonIds = new Set<string>();
  for (const lesson of value.completedLessons) {
    if (!lesson || typeof lesson.id !== "string" || !lesson.id || lesson.id.length > 120 ||
        (lesson.completedAt !== undefined && !isDate(lesson.completedAt)) || lessonIds.has(lesson.id)) {
      throw new Error("The learning archive contains an invalid lesson record.");
    }
    lessonIds.add(lesson.id);
  }
  if (value.guidedPracticeSession !== undefined && !parseDailyPracticeSession(JSON.stringify(value.guidedPracticeSession))) {
    throw new Error("The learning archive contains an invalid guided practice session.");
  }
  if (value.weeklyGoal !== undefined && !parseWeeklyGoal(value.weeklyGoal)) {
    throw new Error("The learning archive contains an invalid weekly practice goal.");
  }
  if (value.personalSongs !== undefined && (!Array.isArray(value.personalSongs) || value.personalSongs.length > 200 || !value.personalSongs.every(song => normalizeSong(song) !== null))) {
    throw new Error("The learning archive contains an invalid personal song.");
  }
  if (value.customGrooves !== undefined && (!Array.isArray(value.customGrooves) || value.customGrooves.length > 100 || parseCustomGrooves(JSON.stringify(value.customGrooves)).length !== value.customGrooves.length)) {
    throw new Error("The learning archive contains an invalid custom groove.");
  }
  let trainerPractice: TrainerPortableData | undefined;
  if (value.trainerPractice !== undefined) {
    const rawTrainer = value.trainerPractice as Partial<TrainerPortableData> | null;
    if (!rawTrainer || typeof rawTrainer !== "object" || !Array.isArray(rawTrainer.rounds)) throw new Error("The learning archive contains invalid Trainer data.");
    const rounds = parseTrainerPortableRounds(rawTrainer.rounds);
    const routine = rawTrainer.routine === undefined ? undefined : parseTrainerPortableRoutine(rawTrainer.routine);
    const cueSequences = rawTrainer.cueSequences === undefined ? undefined : parseTrainerPortableCueSequences(rawTrainer.cueSequences);
    const coachFeedback = rawTrainer.coachFeedback === undefined ? undefined : parseTrainerPortableCoachFeedback(rawTrainer.coachFeedback);
    if (!rounds || (rawTrainer.routine !== undefined && !routine) || (rawTrainer.cueSequences !== undefined && !cueSequences) || (rawTrainer.coachFeedback !== undefined && !coachFeedback)) {
      throw new Error("The learning archive contains invalid Trainer rounds, routines, cue sequences, or coach notes.");
    }
    trainerPractice = { rounds, ...(routine ? { routine } : {}), ...(cueSequences ? { cueSequences } : {}), ...(coachFeedback ? { coachFeedback } : {}) };
  }
  const earTraining = value.earTraining === undefined ? undefined : parsePortableEarHistory(value.earTraining);
  if (value.earTraining !== undefined && !earTraining) throw new Error("The learning archive contains invalid ear-training history.");
  if (value.earTrainingPacks !== undefined && (!Array.isArray(value.earTrainingPacks) || value.earTrainingPacks.length > 100 || !isPortableEarTrainingPacks(value.earTrainingPacks))) {
    throw new Error("The learning archive contains invalid ear-training packs.");
  }
  if (value.setlists !== undefined && (!Array.isArray(value.setlists) || value.setlists.length > 100 || !isPortableBarSetlists(value.setlists))) {
    throw new Error("The learning archive contains invalid notation-bar setlists.");
  }
  let sightReading: PortableProgressTransfer["sightReading"];
  if (value.sightReading !== undefined) {
    const rawSight = value.sightReading;
    if (!rawSight || typeof rawSight !== "object" || !Array.isArray(rawSight.attempts) || rawSight.attempts.length > 100 ||
        (rawSight.goal !== undefined && !parseSightGoal(JSON.stringify(rawSight.goal))) ||
        (rawSight.templates !== undefined && (!Array.isArray(rawSight.templates) || rawSight.templates.length > 40 || parseSightTemplates(JSON.stringify(rawSight.templates)).length !== rawSight.templates.length))) {
      throw new Error("The learning archive contains invalid sight-reading data.");
    }
    const parsedAttempts = parseSightHistory(JSON.stringify({ version: 1, attempts: rawSight.attempts }));
    if (parsedAttempts.length !== rawSight.attempts.length || new Set(parsedAttempts.map(row => row.id)).size !== parsedAttempts.length) throw new Error("The learning archive contains invalid sight-reading attempts.");
    sightReading = { attempts: parsedAttempts, ...(rawSight.goal ? { goal: parseSightGoal(JSON.stringify(rawSight.goal))! } : {}), ...(rawSight.templates?.length ? { templates: parseSightTemplates(JSON.stringify(rawSight.templates)) } : {}) };
  }
  const sessionIds = new Set<string>();
  for (const session of value.practiceSessions) {
    if (!session || typeof session.id !== "string" || !session.id || session.id.length > 120 || sessionIds.has(session.id) ||
        typeof session.patternId !== "string" || !session.patternId || session.patternId.length > 160 ||
        typeof session.patternName !== "string" || !session.patternName || session.patternName.length > 200 ||
        !Number.isInteger(session.bpm) || session.bpm < 40 || session.bpm > 200 || !isDate(session.playedAt) ||
        !Number.isInteger(session.score) || session.score < 0 || session.score > 100 ||
        !Number.isInteger(session.accuracy) || session.accuracy < 0 || session.accuracy > 100 ||
        ![session.great, session.good, session.miss, session.extra, session.maxCombo].every((count) => Number.isInteger(count) && count >= 0 && count <= 100_000)) {
      throw new Error("The learning archive contains an invalid practice session.");
    }
    sessionIds.add(session.id);
  }
  return {
    ...value,
    personalSongs: value.personalSongs?.map(song => normalizeSong(song)!).filter(song => song.bundled !== true),
    customGrooves: value.customGrooves === undefined ? undefined : parseCustomGrooves(JSON.stringify(value.customGrooves)),
    trainerPractice,
    earTraining,
    earTrainingPacks: value.earTrainingPacks,
    setlists: value.setlists,
    sightReading
  } as PortableProgressTransfer;
}

const PORTABLE_DRUM_VOICES = new Set(["kick", "snare", "hihat", "openhat", "ride", "rimshot", "tom", "crash", "cowbell", "shaker", "tambourine", ...Array.from({ length: 8 }, (_, index) => `custom${index + 1}`)]);
function isPortableEarTrainingPacks(value: unknown[]): value is PortableEarTrainingPack[] {
  const ids = new Set<string>();
  return value.every((raw) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
    const pack = raw as Partial<PortableEarTrainingPack>;
    if (typeof pack.id !== "string" || !pack.id || pack.id.length > 120 || ids.has(pack.id) || typeof pack.name !== "string" || !pack.name.trim() || pack.name.length > 80 ||
        (pack.createdAt !== undefined && !isDate(pack.createdAt)) || !Array.isArray(pack.items) || pack.items.length < 1 || pack.items.length > 12) return false;
    ids.add(pack.id);
    const patternIds = new Set<string>();
    return pack.items.every((item) => {
      if (!item || typeof item !== "object" || typeof item.id !== "string" || !item.id || item.id.length > 160 || patternIds.has(item.id) ||
          typeof item.name !== "string" || !item.name.trim() || item.name.length > 120 || !Number.isFinite(item.beats) || item.beats < 0.5 || item.beats > 64 || item.beats * 2 % 1 !== 0 ||
          !Number.isInteger(item.subdivision) || item.subdivision < 4 || item.subdivision > 240 || item.subdivision % 4 !== 0 || item.beats * item.subdivision / 4 % 1 !== 0 ||
          !Number.isInteger(item.defaultBpm) || item.defaultBpm < 40 || item.defaultBpm > 200 || typeof item.meter !== "string" || !item.meter || item.meter.length > 12 || !Array.isArray(item.hits) || item.hits.length > 2048 ||
          (item.tradition !== undefined && (typeof item.tradition !== "string" || item.tradition.length > 100)) ||
          (item.traditionNote !== undefined && (typeof item.traditionNote !== "string" || item.traditionNote.length > 400)) ||
          (item.traditionSource !== undefined && (typeof item.traditionSource !== "string" || item.traditionSource.length > 320 || !/^https?:\/\//i.test(item.traditionSource))) ||
          item.hits.some(hit => !hit || !Number.isInteger(hit.step) || hit.step < 0 || hit.step >= item.beats * item.subdivision / 4 || !PORTABLE_DRUM_VOICES.has(hit.instrument) || (hit.accent !== undefined && typeof hit.accent !== "boolean"))) return false;
      patternIds.add(item.id);
      return true;
    });
  });
}

export function parsePortableEarTrainingPacks(value: unknown): PortableEarTrainingPack[] | null {
  return Array.isArray(value) && value.length <= 100 && isPortableEarTrainingPacks(value) ? value : null;
}

function isPortableBarSetlists(value: unknown[]): value is PortableBarSetlist[] {
  const ids = new Set<string>();
  return value.every((raw) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
    const setlist = raw as Partial<PortableBarSetlist>;
    if (typeof setlist.id !== "string" || !setlist.id || setlist.id.length > 120 || ids.has(setlist.id) || typeof setlist.name !== "string" || !setlist.name.trim() || setlist.name.length > 80 ||
        (setlist.createdAt !== undefined && !isDate(setlist.createdAt)) || (setlist.updatedAt !== undefined && !isDate(setlist.updatedAt)) || (setlist.notes !== undefined && (typeof setlist.notes !== "string" || setlist.notes.length > 2000)) || !Array.isArray(setlist.entries) || setlist.entries.length > 100) return false;
    ids.add(setlist.id);
    const entryIds = new Set<string>();
    return setlist.entries.every(entry => {
      if (!entry || typeof entry.id !== "string" || !entry.id || entry.id.length > 120 || entryIds.has(entry.id) || typeof entry.songId !== "string" || !entry.songId || entry.songId.length > 160 ||
          typeof entry.sectionId !== "string" || !entry.sectionId || entry.sectionId.length > 160 || typeof entry.partId !== "string" || !entry.partId || entry.partId.length > 160 ||
          !Number.isInteger(entry.bar) || entry.bar < 0 || entry.bar > 63 || !Number.isInteger(entry.bpm) || entry.bpm < 40 || entry.bpm > 200 || ![1, 2, 4, 8, 16].includes(entry.repetitions) ||
          (entry.breakSeconds !== undefined && (!Number.isFinite(entry.breakSeconds) || entry.breakSeconds < 0 || entry.breakSeconds > 3600)) ||
          (entry.countInBeats !== undefined && (!Number.isInteger(entry.countInBeats) || entry.countInBeats < 0 || entry.countInBeats > 16)) ||
          (entry.note !== undefined && (typeof entry.note !== "string" || entry.note.length > 500))) return false;
      entryIds.add(entry.id);
      return true;
    });
  });
}

export function parsePortableBarSetlists(value: unknown): PortableBarSetlist[] | null {
  return Array.isArray(value) && value.length <= 100 && isPortableBarSetlists(value) ? value : null;
}

export function mergeProgressTransfer(current: ProgressState, transfer: PortableProgressTransfer): ProgressTransferMerge {
  const validLessonIds = new Set(lessons.map((lesson) => lesson.id));
  const incomingLessons = transfer.completedLessons.filter((lesson) => validLessonIds.has(lesson.id));
  const completedLessons = [...new Set([...current.completedLessons, ...incomingLessons.map((lesson) => lesson.id)])];
  const lessonCompletedAt = { ...current.lessonCompletedAt };
  for (const lesson of incomingLessons) if (lesson.completedAt && !lessonCompletedAt[lesson.id]) lessonCompletedAt[lesson.id] = lesson.completedAt;
  const sessionsById = new Map(current.sessions.map((session) => [session.id, session]));
  const existingIds = new Set(sessionsById.keys());
  for (const session of transfer.practiceSessions) {
    sessionsById.set(session.id, session);
  }
  const sessions = [...sessionsById.values()].sort((a, b) => b.playedAt.localeCompare(a.playedAt)).slice(0, 50);
  const bestScores = { ...current.bestScores };
  for (const [patternId, score] of Object.entries(transfer.bestScores)) bestScores[patternId] = Math.max(bestScores[patternId] ?? 0, score);
  for (const session of transfer.practiceSessions) bestScores[session.patternId] = Math.max(bestScores[session.patternId] ?? 0, session.score);
  const practiceDates = [...new Set([
    ...current.practiceDates,
    ...transfer.practiceSessions.map((session) => localDateKey(session.playedAt))
  ])].sort();
  return {
    progress: {
      ...current,
      completedLessons,
      lessonCompletedAt,
      sessions,
      bestScores,
      practiceDates,
      settings: { ...current.settings, preferredBpm: transfer.preferredBpm }
    },
    addedLessons: incomingLessons.filter((lesson) => !current.completedLessons.includes(lesson.id)).length,
    addedSessions: sessions.filter((session) => !existingIds.has(session.id)).length,
    ignoredLessons: transfer.completedLessons.length - incomingLessons.length
  };
}
