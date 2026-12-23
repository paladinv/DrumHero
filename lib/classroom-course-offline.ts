import { parseTeacherCourseReadingTarget, TEACHER_COURSE_ACTIVITIES, type TeacherCourseActivity, type TeacherCourseReadingTarget } from "./teacher-course-packs";

export type CachedCourseAssignment = {
  id: string;
  classroom_id: string;
  title: string;
  activity: string;
  instructions: string;
  due_at: string | null;
  created_at: string;
  course_id: string;
  course_revision: number;
  course_step: number;
  course_total: number;
  course_title: string;
  course_target: TeacherCourseReadingTarget | null;
};

export type CachedCourseSubmission = {
  assignment_id: string;
  user_id: string;
  note: string;
  submitted_at: string;
  course_target_met: boolean | null;
};

export type OfflineClassroomCourse = {
  classroom_id: string;
  classroom_name: string;
  course_id: string;
  course_title: string;
  course_revision: number;
  saved_at: string;
  assignments: CachedCourseAssignment[];
  submissions: CachedCourseSubmission[];
};

export type PendingCourseSubmission = CachedCourseSubmission;

const COURSE_PREFIX = "drum-hero:offline-classroom-courses:v1:";
const PENDING_PREFIX = "drum-hero:pending-classroom-submissions:v1:";
const READING_TARGET_PREFIX = "drum-hero:classroom-reading-target:v1:";
export const COURSE_READING_TARGET_EVENT = "drum-hero:classroom-reading-target";
const MAX_COURSES = 20;
const MAX_STORAGE_CHARS = 500_000;

export function stageCourseReadingTarget(assignmentId: string, code: string): void {
  if (!assignmentId || !parseTeacherCourseReadingTarget(code)) throw new Error("This classroom reading target is invalid.");
  window.sessionStorage.setItem(`${READING_TARGET_PREFIX}${encodeURIComponent(assignmentId)}`, code);
  window.dispatchEvent(new CustomEvent(COURSE_READING_TARGET_EVENT, { detail: assignmentId }));
}

export function readStagedCourseReadingTarget(assignmentId: string): string | null {
  if (!assignmentId) return null;
  try {
    const key = `${READING_TARGET_PREFIX}${encodeURIComponent(assignmentId)}`;
    const code = window.sessionStorage.getItem(key);
    return parseTeacherCourseReadingTarget(code) ? code : null;
  } catch {
    return null;
  }
}

function clearStagedReadingTargets(assignmentIds: Iterable<string>) {
  try {
    for (const assignmentId of assignmentIds) window.sessionStorage.removeItem(`${READING_TARGET_PREFIX}${encodeURIComponent(assignmentId)}`);
  } catch { /* Session storage may be disabled. */ }
}

function localKey(prefix: string, userId: string) {
  return `${prefix}${encodeURIComponent(userId)}`;
}

function normalizeCachedCourseAssignment(input: unknown): CachedCourseAssignment | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const value = input as Record<string, unknown>;
  const target = value.course_target === null || value.course_target === undefined
    ? null
    : value.course_target && typeof value.course_target === "object" && "code" in value.course_target
      ? parseTeacherCourseReadingTarget((value.course_target as { code?: unknown }).code)
      : null;
  if (value.course_target !== null && value.course_target !== undefined && !target) return null;
  if (typeof value.id !== "string" || !value.id || typeof value.classroom_id !== "string"
    || typeof value.title !== "string" || typeof value.activity !== "string" || !TEACHER_COURSE_ACTIVITIES.includes(value.activity as TeacherCourseActivity) || typeof value.instructions !== "string"
    || typeof value.created_at !== "string" || typeof value.course_id !== "string" || typeof value.course_title !== "string"
    || !Number.isInteger(value.course_revision) || Number(value.course_revision) < 1
    || !Number.isInteger(value.course_step) || Number(value.course_step) < 1
    || !Number.isInteger(value.course_total) || Number(value.course_total) < Number(value.course_step)
    || value.due_at !== null && typeof value.due_at !== "string") return null;
  return {
    id: value.id,
    classroom_id: value.classroom_id,
    title: value.title.slice(0, 100),
    activity: value.activity,
    instructions: value.instructions.slice(0, 1000),
    due_at: value.due_at as string | null,
    created_at: value.created_at,
    course_id: value.course_id,
    course_revision: Number(value.course_revision),
    course_step: Number(value.course_step),
    course_total: Number(value.course_total),
    course_title: value.course_title.slice(0, 80),
    course_target: target,
  };
}

function normalizeCachedSubmission(input: unknown, userId: string): CachedCourseSubmission | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const value = input as Record<string, unknown>;
  const targetMet = value.course_target_met;
  if (typeof value.assignment_id !== "string" || !value.assignment_id || value.user_id !== userId
    || typeof value.note !== "string" || value.note.length > 500 || typeof value.submitted_at !== "string"
    || targetMet !== undefined && targetMet !== null && typeof targetMet !== "boolean") return null;
  return {
    assignment_id: value.assignment_id,
    user_id: userId,
    note: value.note,
    submitted_at: value.submitted_at,
    course_target_met: typeof targetMet === "boolean" ? targetMet : null,
  };
}

function normalizeOfflineCourse(input: unknown, userId: string): OfflineClassroomCourse | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const value = input as Record<string, unknown>;
  if (typeof value.classroom_id !== "string" || !value.classroom_id || typeof value.classroom_name !== "string"
    || typeof value.course_id !== "string" || !value.course_id || typeof value.course_title !== "string"
    || !Number.isInteger(value.course_revision) || Number(value.course_revision) < 1
    || typeof value.saved_at !== "string" || !Array.isArray(value.assignments) || value.assignments.length < 2 || value.assignments.length > 12
    || !Array.isArray(value.submissions) || value.submissions.length > 12) return null;
  const assignments = value.assignments.map(normalizeCachedCourseAssignment);
  const submissions = value.submissions.map(item => normalizeCachedSubmission(item, userId));
  if (assignments.some(item => item === null) || submissions.some(item => item === null)) return null;
  if (assignments.some(item => item?.classroom_id !== value.classroom_id || item?.course_id !== value.course_id)) return null;
  return {
    classroom_id: value.classroom_id,
    classroom_name: value.classroom_name.slice(0, 80),
    course_id: value.course_id,
    course_title: value.course_title.slice(0, 80),
    course_revision: Number(value.course_revision),
    saved_at: value.saved_at,
    assignments: assignments as CachedCourseAssignment[],
    submissions: submissions as CachedCourseSubmission[],
  };
}

export function readOfflineClassroomCourses(userId: string): OfflineClassroomCourse[] {
  if (!userId) return [];
  try {
    const raw = window.localStorage.getItem(localKey(COURSE_PREFIX, userId));
    if (!raw || raw.length > MAX_STORAGE_CHARS) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map(item => normalizeOfflineCourse(item, userId)).filter((item): item is OfflineClassroomCourse => item !== null).slice(0, MAX_COURSES);
  } catch {
    return [];
  }
}

export function writeOfflineClassroomCourses(userId: string, courses: OfflineClassroomCourse[]): void {
  if (!userId) throw new Error("Sign in before saving classroom courses on this device.");
  if (courses.length > MAX_COURSES) throw new Error(`Keep up to ${MAX_COURSES} classroom courses on this device.`);
  const normalized = courses.map(item => normalizeOfflineCourse(item, userId));
  if (normalized.some(item => item === null)) throw new Error("The saved course contains unsupported assignment data.");
  const serialized = JSON.stringify(normalized);
  if (serialized.length > MAX_STORAGE_CHARS) throw new Error("These courses exceed the local storage limit. Remove a saved course and try again.");
  window.localStorage.setItem(localKey(COURSE_PREFIX, userId), serialized);
}

export function removeOfflineClassroomCourse(userId: string, courseId: string, revision: number): { courses: OfflineClassroomCourse[]; pending: PendingCourseSubmission[] } {
  const current = readOfflineClassroomCourses(userId);
  const removed = current.find(item => item.course_id === courseId && item.course_revision === revision);
  const removedIds = new Set(removed?.assignments.map(item => item.id) ?? []);
  clearStagedReadingTargets(removedIds);
  const courses = current.filter(item => item.course_id !== courseId || item.course_revision !== revision);
  const pending = readPendingCourseSubmissions(userId).filter(item => !removedIds.has(item.assignment_id));
  writeOfflineClassroomCourses(userId, courses);
  writePendingCourseSubmissions(userId, pending);
  return { courses, pending };
}

export function clearOfflineClassroomCourses(userId: string, classroomId: string): { courses: OfflineClassroomCourse[]; pending: PendingCourseSubmission[] } {
  const courses = readOfflineClassroomCourses(userId);
  const removedIds = new Set(courses.filter(item => item.classroom_id === classroomId).flatMap(item => item.assignments.map(assignment => assignment.id)));
  clearStagedReadingTargets(removedIds);
  const nextCourses = courses.filter(item => item.classroom_id !== classroomId);
  const nextPending = readPendingCourseSubmissions(userId).filter(item => !removedIds.has(item.assignment_id));
  writeOfflineClassroomCourses(userId, nextCourses);
  writePendingCourseSubmissions(userId, nextPending);
  return { courses: nextCourses, pending: nextPending };
}

export function readPendingCourseSubmissions(userId: string): PendingCourseSubmission[] {
  if (!userId) return [];
  try {
    const raw = window.localStorage.getItem(localKey(PENDING_PREFIX, userId));
    if (!raw || raw.length > MAX_STORAGE_CHARS) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map(item => normalizeCachedSubmission(item, userId)).filter((item): item is PendingCourseSubmission => item !== null).slice(-100);
  } catch {
    return [];
  }
}

export function writePendingCourseSubmissions(userId: string, submissions: PendingCourseSubmission[]): void {
  if (!userId) throw new Error("Sign in before saving classroom submissions on this device.");
  if (submissions.length > 100) throw new Error("There are too many submissions waiting to sync. Reconnect and try again.");
  const normalized = submissions.map(item => normalizeCachedSubmission(item, userId));
  if (normalized.some(item => item === null)) throw new Error("The queued submission contains unsupported data.");
  const serialized = JSON.stringify(normalized);
  if (serialized.length > MAX_STORAGE_CHARS) throw new Error("Queued submissions exceed the local storage limit.");
  window.localStorage.setItem(localKey(PENDING_PREFIX, userId), serialized);
}
