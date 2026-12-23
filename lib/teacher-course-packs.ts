import { normalizeSightSettings, parseSightExerciseSnapshot, type SightSettings } from "./sight-reading";

export const TEACHER_COURSE_FORMAT = "drum-hero-teacher-course" as const;
export const TEACHER_COURSE_MAX_STEPS = 12;
export const TEACHER_COURSE_MAX_SAVED = 20;
const TEACHER_COURSE_STORAGE_PREFIX = "drum-hero:teacher-course-packs:v1:";
const SIGHT_METERS = ["2/4", "3/4", "4/4", "5/4", "6/8", "7/8", "9/8", "12/8"] as const;

export type TeacherCourseReadingTarget = {
  kind: "sight-reading";
  code: string;
  seed: number;
  title: string;
  level: "Beginner" | "Intermediate" | "Advanced";
  meter: typeof SIGHT_METERS[number];
  bpm: number;
  minimumAccuracy: number;
  dueDate?: string;
};

export const TEACHER_COURSE_ACTIVITIES = [
  "/learn", "/practice", "/trainer", "/rudiments", "/grooves", "/ear-training",
  "/play-alongs", "/song-library", "/sight-reading",
] as const;

export type TeacherCourseActivity = typeof TEACHER_COURSE_ACTIVITIES[number];
export type TeacherCourseStep = {
  id: string;
  title: string;
  activity: TeacherCourseActivity;
  instructions: string;
  successCriteria: string;
  sightReadingAssignmentCode?: string;
};
export type TeacherCoursePack = {
  format: typeof TEACHER_COURSE_FORMAT;
  version: 1;
  id: string;
  title: string;
  summary: string;
  revision: number;
  createdAt: string;
  updatedAt: string;
  steps: TeacherCourseStep[];
};

const cleanText = (value: unknown, max: number) => typeof value === "string" ? value.trim().slice(0, max) : "";

export function parseTeacherCourseReadingTarget(code: unknown): TeacherCourseReadingTarget | null {
  if (typeof code !== "string" || code.length > 25_000 || !code.startsWith("DH-SA1:")) return null;
  try {
    const payload = code.slice(7).replaceAll("-", "+").replaceAll("_", "/");
    const padded = payload.padEnd(payload.length + ((4 - payload.length % 4) % 4), "=");
    const parsed: unknown = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(padded), character => character.charCodeAt(0))));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const value = parsed as Record<string, unknown>;
    const settings = value.settings;
    if (![1, 2].includes(Number(value.version)) || !Number.isInteger(value.seed) || Number(value.seed) < 0 || Number(value.seed) > 0xffffffff
      || !settings || typeof settings !== "object" || Array.isArray(settings)) return null;
    const readingSettings = settings as Record<string, unknown>;
    const minimumAccuracy = Number(value.minimumAccuracy);
    const normalizedSettings = normalizeSightSettings(readingSettings as unknown as SightSettings);
    if (!Number.isInteger(minimumAccuracy) || minimumAccuracy < 50 || minimumAccuracy > 100
      || !["Beginner", "Intermediate", "Advanced"].includes(String(readingSettings.level))
      || !SIGHT_METERS.includes(readingSettings.meter as typeof SIGHT_METERS[number])
      || !Number.isInteger(readingSettings.bpm) || Number(readingSettings.bpm) < 40 || Number(readingSettings.bpm) > 200
      || Object.entries(normalizedSettings).some(([key, setting]) => JSON.stringify(readingSettings[key]) !== JSON.stringify(setting))) return null;
    if (Number(value.version) === 2) {
      const exercise = parseSightExerciseSnapshot(value.exercise);
      if (!exercise || exercise.seed !== Number(value.seed)
        || Object.entries(normalizedSettings).some(([key, setting]) => JSON.stringify(exercise.settings[key as keyof SightSettings]) !== JSON.stringify(setting))) return null;
    }
    if (value.dueDate !== undefined && (typeof value.dueDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value.dueDate)
      || Number.isNaN(Date.parse(`${value.dueDate}T00:00:00Z`))
      || !new Date(`${value.dueDate}T00:00:00Z`).toISOString().startsWith(value.dueDate))) return null;
    return {
      kind: "sight-reading",
      code,
      seed: Number(value.seed),
      title: cleanText(value.title, 80) || "Reading assignment",
      level: readingSettings.level as TeacherCourseReadingTarget["level"],
      meter: readingSettings.meter as TeacherCourseReadingTarget["meter"],
      bpm: Number(readingSettings.bpm),
      minimumAccuracy,
      ...(typeof value.dueDate === "string" ? { dueDate: value.dueDate } : {}),
    };
  } catch {
    return null;
  }
}

export function normalizeTeacherCoursePack(input: unknown): TeacherCoursePack | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const value = input as Record<string, unknown>;
  if (value.format !== TEACHER_COURSE_FORMAT || value.version !== 1 || !Array.isArray(value.steps) || value.steps.length < 2 || value.steps.length > TEACHER_COURSE_MAX_STEPS) return null;
  const id = cleanText(value.id, 100);
  const title = cleanText(value.title, 80);
  const summary = cleanText(value.summary, 500);
  const revision = Number(value.revision);
  const createdAt = typeof value.createdAt === "string" && !Number.isNaN(Date.parse(value.createdAt)) ? value.createdAt : "";
  const updatedAt = typeof value.updatedAt === "string" && !Number.isNaN(Date.parse(value.updatedAt)) ? value.updatedAt : "";
  if (!id || !title || !Number.isInteger(revision) || revision < 1 || revision > 100_000 || !createdAt || !updatedAt) return null;
  const ids = new Set<string>();
  const steps: TeacherCourseStep[] = [];
  for (const raw of value.steps) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const step = raw as Record<string, unknown>;
    const stepId = cleanText(step.id, 100);
    const stepTitle = cleanText(step.title, 80);
    const activity = step.activity;
    const instructions = cleanText(step.instructions, 1000);
    const successCriteria = cleanText(step.successCriteria, 400);
    const sightReadingAssignmentCode = cleanText(step.sightReadingAssignmentCode, 25_000);
    if (!stepId || ids.has(stepId) || !stepTitle || typeof activity !== "string" || !TEACHER_COURSE_ACTIVITIES.includes(activity as TeacherCourseActivity)) return null;
    if (sightReadingAssignmentCode && (activity !== "/sight-reading" || !parseTeacherCourseReadingTarget(sightReadingAssignmentCode))) return null;
    ids.add(stepId);
    steps.push({ id: stepId, title: stepTitle, activity: activity as TeacherCourseActivity, instructions, successCriteria, ...(sightReadingAssignmentCode ? { sightReadingAssignmentCode } : {}) });
  }
  return { format: TEACHER_COURSE_FORMAT, version: 1, id, title, summary, revision, createdAt, updatedAt, steps };
}

export function readTeacherCoursePacks(userId: string): TeacherCoursePack[] {
  if (!userId) return [];
  try {
    const raw = window.localStorage.getItem(`${TEACHER_COURSE_STORAGE_PREFIX}${encodeURIComponent(userId)}`);
    if (!raw || raw.length > 500_000) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map(normalizeTeacherCoursePack).filter((pack): pack is TeacherCoursePack => pack !== null).slice(0, TEACHER_COURSE_MAX_SAVED);
  } catch {
    return [];
  }
}

export function writeTeacherCoursePacks(userId: string, packs: TeacherCoursePack[]): void {
  if (!userId) throw new Error("Sign in before saving teacher course templates on this device.");
  const normalized = packs.map(normalizeTeacherCoursePack);
  if (normalized.some(pack => pack === null) || normalized.length > TEACHER_COURSE_MAX_SAVED) {
    throw new Error(`Keep up to ${TEACHER_COURSE_MAX_SAVED} valid course templates on this device.`);
  }
  const serialized = JSON.stringify(normalized);
  if (serialized.length > 500_000) throw new Error("These course templates exceed the local storage limit. Remove a template and try again.");
  window.localStorage.setItem(`${TEACHER_COURSE_STORAGE_PREFIX}${encodeURIComponent(userId)}`, serialized);
}
