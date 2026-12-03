export const TEACHER_COURSE_FORMAT = "drum-hero-teacher-course" as const;
export const TEACHER_COURSE_MAX_STEPS = 12;
export const TEACHER_COURSE_MAX_SAVED = 20;
const TEACHER_COURSE_STORAGE_PREFIX = "drum-hero:teacher-course-packs:v1:";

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
    if (!stepId || ids.has(stepId) || !stepTitle || typeof activity !== "string" || !TEACHER_COURSE_ACTIVITIES.includes(activity as TeacherCourseActivity)) return null;
    ids.add(stepId);
    steps.push({ id: stepId, title: stepTitle, activity: activity as TeacherCourseActivity, instructions, successCriteria });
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
