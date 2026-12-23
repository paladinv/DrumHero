"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { User } from "@supabase/supabase-js";
import { getSongCloudClient, songCloudConfigured } from "@/lib/song-cloud";
import { EAR_HISTORY_KEY, parseEarHistory } from "@/lib/ear-training";
import { isValidSightTeacherReport, SIGHT_VOICES, type SightTeacherReportLine } from "@/lib/sight-reading";
import { learnerProfileIdFromBrowser, learnerStorageKey } from "@/lib/learner-profiles";
import { normalizeTeacherCoursePack, parseTeacherCourseReadingTarget, readTeacherCoursePacks, TEACHER_COURSE_FORMAT, TEACHER_COURSE_MAX_STEPS, writeTeacherCoursePacks, type TeacherCourseActivity, type TeacherCoursePack, type TeacherCourseReadingTarget, type TeacherCourseStep } from "@/lib/teacher-course-packs";
import { clearOfflineClassroomCourses, readOfflineClassroomCourses, readPendingCourseSubmissions, removeOfflineClassroomCourse, stageCourseReadingTarget, writeOfflineClassroomCourses, writePendingCourseSubmissions, type CachedCourseAssignment, type CachedCourseSubmission, type OfflineClassroomCourse, type PendingCourseSubmission } from "@/lib/classroom-course-offline";
import { EarTrainingClassroomLive } from "@/components/EarTrainingClassroomLive";

type Classroom = { id: string; name: string; owner_id: string; created_at: string };
type Member = { classroom_id: string; user_id: string; display_name: string; joined_at: string };
type Assignment = {
  id: string;
  classroom_id: string;
  title: string;
  activity: string;
  instructions: string;
  due_at: string | null;
  created_at: string;
  course_id: string | null;
  course_revision: number | null;
  course_step: number | null;
  course_total: number | null;
  course_title: string | null;
  course_target: TeacherCourseReadingTarget | null;
  course_target_invalid?: boolean;
};
type Submission = CachedCourseSubmission;
type InviteNotice = { classroomId: string; code: string; expiresAt?: string };
type EarScoreSummary = { scores: number[]; average: number; best: number; count: number };

const EAR_SCORE_CODE = "DH-EAR1:";

function earScoreSummary(note: string): EarScoreSummary | null {
  const code = note.match(/DH-EAR1:([A-Za-z0-9_-]{1,160})/)?.[1];
  if (!code) return null;
  try {
    const base64 = code.replaceAll("-", "+").replaceAll("_", "/").padEnd(code.length + ((4 - code.length % 4) % 4), "=");
    const binary = atob(base64);
    const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
    const value = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
    if (value.v !== 1 || !Array.isArray(value.s) || value.s.length < 1 || value.s.length > 5
      || !value.s.every(score => Number.isInteger(score) && Number(score) >= 0 && Number(score) <= 100)) return null;
    const scores = value.s as number[];
    return { scores, average: Math.round(scores.reduce((sum, score) => sum + score, 0) / scores.length), best: Math.max(...scores), count: scores.length };
  } catch { return null; }
}

function visibleSubmissionNote(note: string) {
  return note.replace(/(?:^|\s)DH-EAR1:[A-Za-z0-9_-]{1,160}|(?:^|\s)DH-SUB1:[A-Za-z0-9_-]{1,70000}/g, " ").trim();
}

function currentEarScoreCode(): string | null {
  try {
    const profileId = learnerProfileIdFromBrowser();
    const history = parseEarHistory(window.localStorage.getItem(learnerStorageKey(EAR_HISTORY_KEY, profileId)));
    const scores = history.filter(result => !result.assisted).slice(-5).map(result => Math.round(result.score));
    if (!scores.length) return null;
    const code = btoa(JSON.stringify({ v: 1, s: scores })).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/g, "");
    return `${EAR_SCORE_CODE}${code}`;
  } catch { return null; }
}

const activities = [
  ["/learn", "Learn"], ["/practice", "Practice"], ["/trainer", "Trainer"],
  ["/rudiments", "Rudiments"], ["/grooves", "Grooves"], ["/ear-training", "Ear Training"],
  ["/play-alongs", "Play-Alongs"], ["/song-library", "Song Library"], ["/sight-reading", "Sight Reading"],
] as const;

function sightReadingResult(note: string): { accuracy: number; score: number; level?: string; meter?: string; rhythm?: string; bpm?: number; classification?: string; assignmentSeed?: number; report?: SightTeacherReportLine[] } | null {
  const code = note.match(/DH-SUB1:([A-Za-z0-9_-]+)/)?.[1];
  if (!code) return null;
  try {
    const base64 = code.replaceAll("-", "+").replaceAll("_", "/").padEnd(code.length + ((4 - code.length % 4) % 4), "=");
    const binary = atob(base64);
    const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
    const value = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
    if (![1, 2].includes(Number(value.version)) || typeof value.accuracy !== "number" || !Number.isInteger(value.accuracy) || value.accuracy < 0 || value.accuracy > 100 || typeof value.score !== "number" || !Number.isInteger(value.score) || value.score < 0 || value.score > 100
      || value.assignmentSeed !== undefined && (!Number.isInteger(value.assignmentSeed) || Number(value.assignmentSeed) < 0 || Number(value.assignmentSeed) > 0xffffffff)
      || Number(value.version) === 2 && !isValidSightTeacherReport(value.report)) return null;
    const rhythm = typeof value.rhythm === "string" && ["mixed", "quarters", "eighths", "sixteenths", "triplets", "quintuplets", "septuplets"].includes(value.rhythm) ? value.rhythm : undefined;
    return { accuracy: value.accuracy, score: value.score, level: typeof value.level === "string" ? value.level : undefined, meter: typeof value.meter === "string" ? value.meter : undefined, rhythm, bpm: typeof value.bpm === "number" ? value.bpm : undefined, classification: typeof value.classification === "string" ? value.classification : undefined, assignmentSeed: typeof value.assignmentSeed === "number" ? value.assignmentSeed : undefined, report: isValidSightTeacherReport(value.report) ? value.report : undefined };
  } catch { return null; }
}

type SightReadingResult = NonNullable<ReturnType<typeof sightReadingResult>>;

function matchingCourseReadingResult(note: string, target: TeacherCourseReadingTarget): SightReadingResult | null {
  const result = sightReadingResult(note);
  return result && result.assignmentSeed === target.seed && result.classification === "reading"
    && result.level === target.level && result.meter === target.meter && result.bpm === target.bpm ? result : null;
}

function messageFrom(error: unknown) {
  const message = error && typeof error === "object" && "message" in error && typeof error.message === "string"
    ? error.message : "The classroom request could not be completed.";
  const code = error && typeof error === "object" && "code" in error && typeof error.code === "string" ? error.code : "";
  if (/course_id|course_revision|course_step|course_target|course_target_met/i.test(message) && /does not exist|could not find|schema cache|not found/i.test(message)) {
    return "Classroom course progress is not enabled in this Supabase project yet. Apply supabase/migrations/202612040001_classroom_course_progress.sql, then reload this page.";
  }
  if (/drum_classroom|create_drum_classroom|join_drum_classroom|rotate_drum_classroom_invite/i.test(message)
    && (/does not exist|could not find|schema cache|not found/i.test(message) || code === "PGRST202" || code === "PGRST205")) {
    return "Classroom groups are not enabled in this Supabase project yet. Apply supabase/migrations/202611170005_classroom_groups.sql, then reload this page.";
  }
  return message;
}

type CourseAssignmentMeta = { id: string; title: string; revision: number; step: number; total: number };

function courseAssignmentMeta(assignment: Assignment): CourseAssignmentMeta | null {
  if (assignment.course_id && assignment.course_title && assignment.course_revision && assignment.course_step && assignment.course_total) {
    return { id: assignment.course_id, title: assignment.course_title, revision: assignment.course_revision, step: assignment.course_step, total: assignment.course_total };
  }
  const match = assignment.title.match(/^(.*?) v(\d+) · (\d+)\/(\d+) · /);
  if (!match) return null;
  return { id: `${match[1] ?? ""}:${match[2] ?? ""}`, title: match[1] ?? "Course", revision: Number(match[2]), step: Number(match[3]), total: Number(match[4]) };
}

function classroomAssignmentOrder(first: Assignment, second: Assignment) {
  const a = courseAssignmentMeta(first), b = courseAssignmentMeta(second);
  if (a && b && a.id === b.id) return b.revision - a.revision || a.step - b.step;
  return second.created_at.localeCompare(first.created_at) || first.title.localeCompare(second.title);
}

export function TeacherClassroomGroups() {
  const [client, setClient] = useState<ReturnType<typeof getSongCloudClient>>(null);
  const [user, setUser] = useState<User | null>(null);
  const [classrooms, setClassrooms] = useState<Classroom[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [className, setClassName] = useState("");
  const [joinCode, setJoinCode] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [joinConsent, setJoinConsent] = useState(false);
  const [assignmentTitle, setAssignmentTitle] = useState("");
  const [assignmentActivity, setAssignmentActivity] = useState<string>("/practice");
  const [assignmentInstructions, setAssignmentInstructions] = useState("");
  const [assignmentDueAt, setAssignmentDueAt] = useState("");
  const [coursePacks, setCoursePacks] = useState<TeacherCoursePack[]>([]);
  const [offlineCoursePacks, setOfflineCoursePacks] = useState<OfflineClassroomCourse[]>([]);
  const [pendingCourseSubmissions, setPendingCourseSubmissions] = useState<PendingCourseSubmission[]>([]);
  const [courseId, setCourseId] = useState("");
  const [courseTitle, setCourseTitle] = useState("");
  const [courseSummary, setCourseSummary] = useState("");
  const [courseDueAt, setCourseDueAt] = useState("");
  const [courseSteps, setCourseSteps] = useState<TeacherCourseStep[]>([{ id: "step-1", title: "", activity: "/learn", instructions: "", successCriteria: "" }]);
  const [submissionDrafts, setSubmissionDrafts] = useState<Record<string, string>>({});
  const [shareEarScores, setShareEarScores] = useState<Record<string, boolean>>({});
  const [inviteNotice, setInviteNotice] = useState<InviteNotice | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [lastRefreshedAt, setLastRefreshedAt] = useState<Date | null>(null);
  const classroomPanel = useRef<HTMLDetailsElement | null>(null);
  const courseImportInput = useRef<HTMLInputElement | null>(null);
  const classroomPanelOpen = useRef(false);
  const autoRefreshInFlight = useRef(false);
  const pendingSyncInFlight = useRef(false);

  useEffect(() => { setClient(getSongCloudClient()); }, []);

  useEffect(() => {
    if (!user) { setCoursePacks([]); setOfflineCoursePacks([]); setPendingCourseSubmissions([]); return; }
    setCoursePacks(readTeacherCoursePacks(user.id));
    setOfflineCoursePacks(readOfflineClassroomCourses(user.id));
    setPendingCourseSubmissions(readPendingCourseSubmissions(user.id));
  }, [user]);

  useEffect(() => {
    if (!client) return;
    let active = true;
    void client.auth.getSession().then(({ data }) => { if (active) setUser(data.session?.user ?? null); });
    const { data } = client.auth.onAuthStateChange((_event, session) => {
      if (!active) return;
      setUser(session?.user ?? null);
      setClassrooms([]); setMembers([]); setAssignments([]); setSubmissions([]);
      setInviteNotice(null); setMessage("");
    });
    return () => { active = false; data.subscription.unsubscribe(); };
  }, [client]);

  const refresh = useCallback(async () => {
    if (!client || !user) return;
    setLoading(true);
    try {
      const roomResult = await client.from("drum_classrooms")
        .select("id,name,owner_id,created_at").order("created_at", { ascending: false });
      if (roomResult.error) throw roomResult.error;
      const rooms = (roomResult.data ?? []) as Classroom[];
      setClassrooms(rooms);
      const roomIds = rooms.map((room) => room.id);
      if (!roomIds.length) {
        setMembers([]); setAssignments([]); setSubmissions([]);
        return;
      }
      const [memberResult, assignmentResult] = await Promise.all([
        client.from("drum_classroom_memberships").select("classroom_id,user_id,display_name,joined_at").in("classroom_id", roomIds),
        client.from("drum_classroom_assignments").select("id,classroom_id,title,activity,instructions,due_at,created_at,course_id,course_title,course_revision,course_step,course_total,course_target").in("classroom_id", roomIds).order("created_at", { ascending: false }),
      ]);
      if (memberResult.error) throw memberResult.error;
      if (assignmentResult.error) throw assignmentResult.error;
      const memberRows = (memberResult.data ?? []) as Member[];
      const assignmentRows = ((assignmentResult.data ?? []) as Assignment[]).map(item => {
        const rawTarget = item.course_target as unknown;
        const code = rawTarget && typeof rawTarget === "object" && "code" in rawTarget ? (rawTarget as { code?: unknown }).code : undefined;
        const courseTarget = parseTeacherCourseReadingTarget(code);
        return { ...item, course_target: courseTarget, course_target_invalid: rawTarget !== null && rawTarget !== undefined && !courseTarget };
      });
      setMembers(memberRows); setAssignments(assignmentRows);
      const assignmentIds = assignmentRows.map((assignment) => assignment.id);
      if (!assignmentIds.length) { setSubmissions([]); return; }
      const submissionResult = await client.from("drum_classroom_submissions")
        .select("assignment_id,user_id,note,submitted_at,course_target_met").in("assignment_id", assignmentIds);
      if (submissionResult.error) throw submissionResult.error;
      const submissionRows = (submissionResult.data ?? []) as Submission[];
      setSubmissions(submissionRows);
      const savedCourses = readOfflineClassroomCourses(user.id);
      if (savedCourses.length) {
        const refreshedPacks = savedCourses.map(pack => {
          const savedIds = new Set(pack.assignments.map(item => item.id));
          const currentAssignments = assignmentRows.filter(item => savedIds.has(item.id));
          const mergedAssignments = pack.assignments.map(saved => {
            const current = currentAssignments.find(item => item.id === saved.id);
            return current && current.course_id && current.course_title && current.course_revision && current.course_step && current.course_total
              ? { ...saved, ...current } as CachedCourseAssignment
              : saved;
          });
          const ownSubmissions = submissionRows.filter(item => item.user_id === user.id && savedIds.has(item.assignment_id)).map(item => ({
            ...item,
            course_target_met: item.course_target_met ?? null,
          }));
          return { ...pack, assignments: mergedAssignments, submissions: ownSubmissions };
        });
        try { writeOfflineClassroomCourses(user.id, refreshedPacks); setOfflineCoursePacks(refreshedPacks); }
        catch { setOfflineCoursePacks(savedCourses); }
      }
    } catch (error) {
      setMessage(messageFrom(error));
    } finally {
      setLoading(false);
      setLastRefreshedAt(new Date());
    }
  }, [client, user]);

  useEffect(() => { void refresh(); }, [refresh]);

  useEffect(() => {
    if (!client || !user) return;
    const timer = window.setInterval(() => {
      if (!classroomPanelOpen.current || document.visibilityState !== "visible" || autoRefreshInFlight.current) return;
      autoRefreshInFlight.current = true;
      void refresh().finally(() => { autoRefreshInFlight.current = false; });
    }, 20_000);
    return () => window.clearInterval(timer);
  }, [client, refresh, user]);

  const createClassroom = async (event: FormEvent) => {
    event.preventDefault();
    if (!client || !user || !className.trim()) return;
    setBusy(true); setMessage(""); setInviteNotice(null);
    try {
      const { data, error } = await client.rpc("create_drum_classroom", { p_name: className.trim() });
      if (error) throw error;
      if (!data || typeof data !== "object" || !("id" in data) || !("invite_code" in data)) throw new Error("The classroom was created, but its invite code was not returned. Refresh the list and rotate the invite.");
      const result = data as { id: string; invite_code: string; expires_at?: string };
      setClassName(""); setInviteNotice({ classroomId: result.id, code: result.invite_code, expiresAt: result.expires_at });
      setMessage("Classroom created. Share the invite code only with people who should join.");
      await refresh();
    } catch (error) { setMessage(messageFrom(error)); }
    finally { setBusy(false); }
  };

  const joinClassroom = async (event: FormEvent) => {
    event.preventDefault();
    if (!client || !user || !joinConsent) return;
    setBusy(true); setMessage("");
    try {
      const { error } = await client.rpc("join_drum_classroom", {
        p_join_code: joinCode, p_display_name: displayName.trim(), p_consent: joinConsent,
      });
      if (error) throw error;
      setJoinCode(""); setDisplayName(""); setJoinConsent(false);
      setMessage("You joined the classroom. Its assignments and your completion notes are shared with the teacher.");
      await refresh();
    } catch (error) { setMessage(messageFrom(error)); }
    finally { setBusy(false); }
  };

  const rotateInvite = async (classroom: Classroom) => {
    if (!client) return;
    setBusy(true); setMessage(""); setInviteNotice(null);
    try {
      const { data, error } = await client.rpc("rotate_drum_classroom_invite", { p_classroom_id: classroom.id });
      if (error) throw error;
      if (!data || typeof data !== "object" || !("invite_code" in data)) throw new Error("No invite code was returned. Try rotating it again.");
      const result = data as { invite_code: string; expires_at?: string };
      setInviteNotice({ classroomId: classroom.id, code: result.invite_code, expiresAt: result.expires_at });
      setMessage("A new invite code is ready. The previous code has been revoked.");
    } catch (error) { setMessage(messageFrom(error)); }
    finally { setBusy(false); }
  };

  const createAssignment = async (event: FormEvent, classroom: Classroom) => {
    event.preventDefault();
    if (!client || !user || !assignmentTitle.trim()) return;
    setBusy(true); setMessage("");
    try {
      const { error } = await client.from("drum_classroom_assignments").insert({
        classroom_id: classroom.id, created_by: user.id, title: assignmentTitle.trim(),
        activity: assignmentActivity, instructions: assignmentInstructions.trim(), due_at: assignmentDueAt || null,
      });
      if (error) throw error;
      setAssignmentTitle(""); setAssignmentInstructions(""); setAssignmentDueAt("");
      setMessage(`Assignment added to ${classroom.name}.`);
      await refresh();
    } catch (error) { setMessage(messageFrom(error)); }
    finally { setBusy(false); }
  };

  const buildCoursePack = () => {
    const existing = coursePacks.find(pack => pack.id === courseId);
    const now = new Date().toISOString();
    return normalizeTeacherCoursePack({
      format: TEACHER_COURSE_FORMAT,
      version: 1,
      id: existing?.id ?? crypto.randomUUID(),
      title: courseTitle,
      summary: courseSummary,
      revision: (existing?.revision ?? 0) + 1,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      steps: courseSteps,
    });
  };

  const saveCourseTemplate = () => {
    if (!user) return null;
    if (!coursePacks.some(pack => pack.id === courseId) && coursePacks.length >= 20) {
      setMessage("This account already has 20 local course templates. Remove one before saving another.");
      return null;
    }
    const pack = buildCoursePack();
    if (!pack) { setMessage(`A course needs a title and 2 to ${TEACHER_COURSE_MAX_STEPS} valid steps.`); return null; }
    try {
      const next = [pack, ...coursePacks.filter(item => item.id !== pack.id)].slice(0, 20);
      writeTeacherCoursePacks(user.id, next);
      setCoursePacks(next);
      setCourseId(pack.id);
      setMessage(`Saved “${pack.title}” as local template v${pack.revision}.`);
      return pack;
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not save this course template on this device.");
      return null;
    }
  };

  const startNewCourse = () => {
    setCourseId(""); setCourseTitle(""); setCourseSummary(""); setCourseDueAt("");
    setCourseSteps([{ id: crypto.randomUUID(), title: "", activity: "/learn", instructions: "", successCriteria: "" }]);
  };

  const loadCourseTemplate = (id: string) => {
    setCourseId(id);
    setCourseDueAt("");
    const pack = coursePacks.find(item => item.id === id);
    if (!pack) { startNewCourse(); return; }
    setCourseTitle(pack.title); setCourseSummary(pack.summary);
    setCourseSteps(pack.steps.map(step => ({ ...step })));
    setMessage(`Loaded “${pack.title}” template v${pack.revision}. Saving or publishing creates the next revision.`);
  };

  const moveCourseStep = (index: number, offset: -1 | 1) => {
    setCourseSteps(current => {
      const nextIndex = index + offset;
      if (nextIndex < 0 || nextIndex >= current.length) return current;
      const next = [...current];
      const [step] = next.splice(index, 1);
      if (!step) return current;
      next.splice(nextIndex, 0, step);
      return next;
    });
  };

  const importCourseTemplate = async (file?: File) => {
    if (!file || !user) return;
    setMessage("");
    try {
      if (coursePacks.length >= 20) throw new Error("This account already has 20 local course templates. Remove one before importing another.");
      if (file.size > 250_000) throw new Error("Course template files must be 250 KB or smaller.");
      const parsed: unknown = JSON.parse(await file.text());
      const imported = normalizeTeacherCoursePack(parsed);
      if (!imported) throw new Error("This file is not a supported course template or contains invalid steps.");
      const now = new Date().toISOString();
      const copy = normalizeTeacherCoursePack({
        ...imported,
        id: crypto.randomUUID(),
        title: `${imported.title} copy`.slice(0, 80),
        revision: 1,
        createdAt: now,
        updatedAt: now,
      });
      if (!copy) throw new Error("Could not prepare a copy of this course template.");
      const next = [copy, ...coursePacks].slice(0, 20);
      writeTeacherCoursePacks(user.id, next);
      setCoursePacks(next); setCourseId(copy.id); setCourseTitle(copy.title);
      setCourseSummary(copy.summary); setCourseSteps(copy.steps); setCourseDueAt("");
      setMessage(`Imported “${copy.title}” as a new local template.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not import this course template.");
    }
  };

  const deleteCourseTemplate = () => {
    if (!user || !courseId) return;
    const target = coursePacks.find(pack => pack.id === courseId);
    if (!target || !window.confirm(`Remove the local template “${target.title}” v${target.revision}? Published classroom assignments will remain.`)) return;
    try {
      const next = coursePacks.filter(pack => pack.id !== courseId);
      writeTeacherCoursePacks(user.id, next);
      setCoursePacks(next);
      startNewCourse();
      setMessage("Local course template removed. Any published classroom assignments remain.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not remove this local course template.");
    }
  };

  const downloadCourseTemplate = () => {
    const pack = buildCoursePack();
    if (!pack) { setMessage(`Add a course title and 2 to ${TEACHER_COURSE_MAX_STEPS} valid steps before exporting.`); return; }
    const url = URL.createObjectURL(new Blob([JSON.stringify(pack, null, 2)], { type: "application/json" }));
    const anchor = document.createElement("a");
    anchor.href = url; anchor.download = `${pack.title.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase() || "drum-hero-course"}-v${pack.revision}.json`;
    document.body.appendChild(anchor); anchor.click(); anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
    setMessage(`Downloaded “${pack.title}” course template v${pack.revision}.`);
  };

  const publishCourse = async (classroom: Classroom) => {
    if (!client || !user) return;
    setBusy(true); setMessage("");
    try {
      const pack = buildCoursePack();
      if (!pack) throw new Error(`A course needs a title and 2 to ${TEACHER_COURSE_MAX_STEPS} valid steps.`);
      if (!coursePacks.some(item => item.id === pack.id) && coursePacks.length >= 20) throw new Error("This account already has 20 local course templates. Remove one before publishing another.");
      if (pack.steps.some(step => [pack.summary, step.instructions, step.successCriteria ? `Success criteria: ${step.successCriteria}` : ""].filter(Boolean).join("\n\n").length > 1000)) {
        throw new Error("The course summary and each step’s instructions must fit the 1,000-character classroom limit.");
      }
      const rows = pack.steps.map((step, index) => ({
        classroom_id: classroom.id,
        created_by: user.id,
        title: `${pack.title.slice(0, 46)} v${pack.revision} · ${index + 1}/${pack.steps.length} · ${step.title.slice(0, 28)}`.slice(0, 100),
        activity: step.activity,
        instructions: [pack.summary, step.instructions, step.successCriteria ? `Success criteria: ${step.successCriteria}` : ""].filter(Boolean).join("\n\n"),
        due_at: courseDueAt || null,
        course_id: pack.id,
        course_title: pack.title,
        course_revision: pack.revision,
        course_step: index + 1,
        course_total: pack.steps.length,
        course_target: step.sightReadingAssignmentCode ? parseTeacherCourseReadingTarget(step.sightReadingAssignmentCode) : null,
      }));
      const { error } = await client.from("drum_classroom_assignments").insert(rows);
      if (error) throw error;
      const next = [pack, ...coursePacks.filter(item => item.id !== pack.id)].slice(0, 20);
      let templateSaved = true;
      try { writeTeacherCoursePacks(user.id, next); setCoursePacks(next); setCourseId(pack.id); }
      catch { templateSaved = false; }
      setMessage(`Published “${pack.title}” v${pack.revision} as ${pack.steps.length} ordered assignments to ${classroom.name}. Learners submit each step separately.${templateSaved ? "" : " This device could not save the reusable template; download a JSON copy to keep it."}`);
      await refresh();
    } catch (error) { setMessage(messageFrom(error)); }
    finally { setBusy(false); }
  };

  const saveCourseForOffline = (classroom: Classroom, meta: CourseAssignmentMeta, courseAssignments: Assignment[]) => {
    if (!user || courseAssignments.length < 2) return;
    try {
      if (courseAssignments.some(assignment => assignment.course_target_invalid)) throw new Error("A course step has an invalid score target. Refresh the classroom before saving it offline.");
      const assignments: CachedCourseAssignment[] = courseAssignments.map(assignment => ({
        id: assignment.id,
        classroom_id: assignment.classroom_id,
        title: assignment.title,
        activity: assignment.activity,
        instructions: assignment.instructions,
        due_at: assignment.due_at,
        created_at: assignment.created_at,
        course_id: assignment.course_id ?? meta.id,
        course_revision: assignment.course_revision ?? meta.revision,
        course_step: assignment.course_step ?? courseAssignmentMeta(assignment)?.step ?? 1,
        course_total: assignment.course_total ?? meta.total,
        course_title: assignment.course_title ?? meta.title,
        course_target: assignment.course_target,
      }));
      const assignmentIds = new Set(assignments.map(item => item.id));
      const cachedOwn = submissions.filter(item => item.user_id === user.id && assignmentIds.has(item.assignment_id));
      const pendingOwn = pendingCourseSubmissions.filter(item => item.user_id === user.id && assignmentIds.has(item.assignment_id));
      const saved = offlineCoursePacks.filter(item => item.classroom_id !== classroom.id || item.course_id !== meta.id || item.course_revision !== meta.revision);
      const course: OfflineClassroomCourse = {
        classroom_id: classroom.id,
        classroom_name: classroom.name,
        course_id: meta.id,
        course_title: meta.title,
        course_revision: meta.revision,
        saved_at: new Date().toISOString(),
        assignments,
        submissions: [...cachedOwn.filter(item => !pendingOwn.some(pending => pending.assignment_id === item.assignment_id)), ...pendingOwn],
      };
      const next = [course, ...saved].slice(0, 20);
      writeOfflineClassroomCourses(user.id, next);
      setOfflineCoursePacks(next);
      setMessage(`Saved “${meta.title}” v${meta.revision} on this device. Activity pages work offline when the app download is available.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not save this course on this device.");
    }
  };

  const deleteOfflineCourse = (course: OfflineClassroomCourse) => {
    if (!user) return;
    const assignmentIds = new Set(course.assignments.map(item => item.id));
    const queuedCount = pendingCourseSubmissions.filter(item => assignmentIds.has(item.assignment_id)).length;
    if (queuedCount && !window.confirm(`Remove “${course.course_title}” and discard its ${queuedCount} classroom submission${queuedCount === 1 ? "" : "s"} waiting to sync?`)) return;
    try {
      const next = removeOfflineClassroomCourse(user.id, course.course_id, course.course_revision);
      setOfflineCoursePacks(next.courses); setPendingCourseSubmissions(next.pending);
      setMessage(`Removed the offline copy of “${course.course_title}” v${course.course_revision}${next.pending.length < pendingCourseSubmissions.length ? " and its queued submissions" : ""}.`);
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not remove the offline course copy."); }
  };

  const stageReadingTarget = (assignment: Assignment) => {
    if (!assignment.course_target) return true;
    try { stageCourseReadingTarget(assignment.id, assignment.course_target.code); return true; }
    catch (error) { setMessage(error instanceof Error ? error.message : "Could not prepare the assigned reading."); return false; }
  };

  const courseTargetResult = (assignment: Assignment, note: string) => {
    if (assignment.course_target_invalid) throw new Error("This course step has an invalid score target. Refresh the classroom or ask the teacher to republish it.");
    const target = assignment.course_target;
    if (!target) return null;
    const result = matchingCourseReadingResult(note, target);
    if (!result) {
      throw new Error("Paste the first-reading result code for this exact course exercise before submitting.");
    }
    return result.accuracy >= target.minimumAccuracy;
  };

  const submitCompletion = async (assignment: Assignment) => {
    if (!user) return;
    setBusy(true); setMessage("");
    try {
      const typedNote = (submissionDrafts[assignment.id] ?? "").trim();
      const courseTargetMet = courseTargetResult(assignment, typedNote);
      const earCode = assignment.activity === "/ear-training" && shareEarScores[assignment.id] ? currentEarScoreCode() : null;
      if (assignment.activity === "/ear-training" && shareEarScores[assignment.id] && !earCode) {
        throw new Error("No unassisted Ear Training scores are saved on this learner profile yet. Complete a first attempt before sharing a summary.");
      }
      const noteLimit = assignment.activity === "/sight-reading" ? 70_000 : earCode ? 360 : 500;
      const note = [typedNote.slice(0, noteLimit), earCode].filter(Boolean).join("\n");
      const row: PendingCourseSubmission = { assignment_id: assignment.id, user_id: user.id, note, submitted_at: new Date().toISOString(), course_target_met: courseTargetMet };
      if (!navigator.onLine) {
        const isSavedOffline = offlineCoursePacks.some(course => course.assignments.some(item => item.id === assignment.id));
        if (!isSavedOffline) throw new Error("Reconnect and save this course on this device before working offline.");
        const next = [...pendingCourseSubmissions.filter(item => item.assignment_id !== assignment.id), row];
        writePendingCourseSubmissions(user.id, next);
        setPendingCourseSubmissions(next);
        setMessage(courseTargetMet === false ? "Attempt saved on this device. It is below the target and will sync for teacher review when you reconnect." : "Completion saved on this device and will sync with the teacher when you reconnect.");
        return;
      }
      if (!client) throw new Error("Classroom sync is unavailable. Your completion was not sent.");
      const { error } = await client.from("drum_classroom_submissions").upsert({
        assignment_id: assignment.id, user_id: user.id, note, course_target_met: courseTargetMet,
      }, { onConflict: "assignment_id,user_id" });
      if (error) throw error;
      setMessage(courseTargetMet === false ? "Attempt shared. The score is below the course target; you can practice and update it." : "Assignment completion shared with the teacher.");
      await refresh();
    } catch (error) { setMessage(messageFrom(error)); }
    finally { setBusy(false); }
  };

  const syncPendingCourseSubmissions = useCallback(async () => {
    if (!client || !user || !navigator.onLine || pendingSyncInFlight.current) return;
    pendingSyncInFlight.current = true;
    try {
      let pending = readPendingCourseSubmissions(user.id);
      let synced = 0;
      for (const item of pending) {
        const { error } = await client.from("drum_classroom_submissions").upsert({
          assignment_id: item.assignment_id,
          user_id: user.id,
          note: item.note,
          course_target_met: item.course_target_met,
          submitted_at: item.submitted_at,
        }, { onConflict: "assignment_id,user_id" });
        if (error) { setMessage(`An offline classroom submission is still waiting to sync: ${messageFrom(error)}`); break; }
        pending = pending.filter(entry => entry.assignment_id !== item.assignment_id);
        writePendingCourseSubmissions(user.id, pending);
        synced += 1;
      }
      setPendingCourseSubmissions(pending);
      if (synced) { setMessage(`${synced} offline classroom ${synced === 1 ? "submission" : "submissions"} synced.`); await refresh(); }
    } catch (error) {
      setMessage(messageFrom(error));
    } finally {
      pendingSyncInFlight.current = false;
    }
  }, [client, refresh, user]);

  useEffect(() => {
    const onOnline = () => { void syncPendingCourseSubmissions(); };
    window.addEventListener("online", onOnline);
    if (navigator.onLine) void syncPendingCourseSubmissions();
    const retry = window.setInterval(() => { if (navigator.onLine && pendingCourseSubmissions.length) void syncPendingCourseSubmissions(); }, 30_000);
    return () => { window.removeEventListener("online", onOnline); window.clearInterval(retry); };
  }, [pendingCourseSubmissions.length, syncPendingCourseSubmissions]);

  const leaveClassroom = async (classroom: Classroom) => {
    if (!client || !window.confirm(`Leave ${classroom.name}? Your submissions for this classroom will be removed.`)) return;
    setBusy(true); setMessage("");
    try {
      const { error } = await client.rpc("leave_drum_classroom", { p_classroom_id: classroom.id });
      if (error) throw error;
      let localCopiesCleared = true;
      if (user) {
        try {
          const cleared = clearOfflineClassroomCourses(user.id, classroom.id);
          setOfflineCoursePacks(cleared.courses); setPendingCourseSubmissions(cleared.pending);
        } catch { localCopiesCleared = false; }
      }
      setMessage(localCopiesCleared ? `You left ${classroom.name}. Its offline course copies and queued submissions on this device were removed.` : `You left ${classroom.name}, but this device could not remove its saved course copies. Remove them from “Saved courses on this device”.`);
      await refresh();
    } catch (error) { setMessage(messageFrom(error)); }
    finally { setBusy(false); }
  };

  const removeMember = async (classroom: Classroom, member: Member) => {
    if (!client || !window.confirm(`Remove ${member.display_name} from ${classroom.name}? Their class submissions will be deleted.`)) return;
    setBusy(true); setMessage("");
    try {
      const { error } = await client.rpc("remove_drum_classroom_member", { p_classroom_id: classroom.id, p_user_id: member.user_id });
      if (error) throw error;
      setMessage(`${member.display_name} was removed.`); await refresh();
    } catch (error) { setMessage(messageFrom(error)); }
    finally { setBusy(false); }
  };

  const deleteClassroom = async (classroom: Classroom) => {
    if (!client || !window.confirm(`Delete ${classroom.name}, its assignments, members, and submissions? This cannot be undone.`)) return;
    setBusy(true); setMessage("");
    try {
      const { error } = await client.from("drum_classrooms").delete().eq("id", classroom.id);
      if (error) throw error;
      setMessage(`${classroom.name} was deleted.`); await refresh();
    } catch (error) { setMessage(messageFrom(error)); }
    finally { setBusy(false); }
  };

  const deleteAssignment = async (assignment: Assignment) => {
    if (!client || !window.confirm(`Delete “${assignment.title}” and its submissions? This cannot be undone.`)) return;
    setBusy(true); setMessage("");
    try {
      const { error } = await client.from("drum_classroom_assignments").delete().eq("id", assignment.id);
      if (error) throw error;
      setMessage("Assignment and its submissions were deleted."); await refresh();
    } catch (error) { setMessage(messageFrom(error)); }
    finally { setBusy(false); }
  };

  const copyInvite = async () => {
    if (!inviteNotice) return;
    try { await navigator.clipboard.writeText(inviteNotice.code); setMessage("Invite code copied."); }
    catch { setMessage("Copy was unavailable. Select and copy the displayed invite code."); }
  };

  if (!songCloudConfigured()) return <details className="teacher-classroom-groups"><summary>Classrooms across devices</summary><p>Configure the app’s sign-in service to create or join shared classrooms.</p></details>;

  return <details ref={classroomPanel} className="teacher-classroom-groups" onToggle={(event) => { classroomPanelOpen.current = event.currentTarget.open; }}>
    <summary>Shared classrooms and assignments</summary>
    <p>Sign in with the account panel on this Progress page to create or join a classroom. Classroom data includes names, assignment activities and instructions, due dates, member display names, and learner completion timestamps and notes. Course templates stay on this device unless you download and share them; publishing a course shares each numbered step as a classroom assignment. Learners can save course directions and their own submissions locally for offline use. Pending submissions sync after reconnecting; no audio or recordings are included. Live rhythm rooms temporarily share connected member display names and a teacher-selected lesson cue with classroom members. Scores, practice history, learner profiles, audio, and recordings stay private unless a learner chooses to share a sight-reading result code or an Ear Training score summary.</p>
    {user ? <>
      <p>Signed in as {user.email ?? "your account"}. Your classroom access is tied to this account.</p>
      <div className="teacher-classroom-forms">
        <form onSubmit={createClassroom}>
          <h3>Create a classroom</h3>
          <label>Classroom name<input value={className} onChange={(event) => setClassName(event.target.value)} maxLength={80} required /></label>
          <button type="submit" disabled={busy || !className.trim()}>Create and get invite code</button>
        </form>
        <form onSubmit={joinClassroom}>
          <h3>Join a classroom</h3>
          <label>Invite code<input value={joinCode} onChange={(event) => setJoinCode(event.target.value)} maxLength={20} autoCapitalize="characters" autoComplete="off" required /></label>
          <label>Your classroom display name<input value={displayName} onChange={(event) => setDisplayName(event.target.value)} maxLength={60} required /></label>
          <label className="teacher-report-consent"><input type="checkbox" checked={joinConsent} onChange={(event) => setJoinConsent(event.target.checked)} /> I have permission to share this display name and assignment status with the classroom teacher.</label>
          <button type="submit" disabled={busy || !joinCode.trim() || !displayName.trim() || !joinConsent}>Join classroom</button>
        </form>
      </div>
      {inviteNotice && <div className="teacher-classroom-invite" role="status"><strong>New invite code</strong><code>{inviteNotice.code}</code><button type="button" onClick={() => void copyInvite()}>Copy code</button>{inviteNotice.expiresAt && <span>Expires {new Date(inviteNotice.expiresAt).toLocaleDateString()}</span>}<p>Share this once with invited learners. The code cannot be viewed again after leaving this page.</p></div>}
      <div className="teacher-classroom-heading"><div><h3>Your classrooms · {classrooms.length}</h3>{lastRefreshedAt && <small>Last checked {lastRefreshedAt.toLocaleTimeString()} · auto-refreshes every 20 seconds while open and visible</small>}</div><button type="button" className="button-secondary" onClick={() => void refresh()} disabled={loading || busy}>{loading ? "Refreshing…" : "Refresh"}</button></div>
      {!classrooms.length ? <p>{loading ? "Loading classrooms…" : "No connected classrooms available."}</p> : classrooms.map((classroom) => {
        const isOwner = classroom.owner_id === user.id;
        const ownMembership = members.find((member) => member.classroom_id === classroom.id && member.user_id === user.id);
        const roomMembers = members.filter((member) => member.classroom_id === classroom.id);
        const roomAssignments = assignments.filter((assignment) => assignment.classroom_id === classroom.id).sort(classroomAssignmentOrder);
        const courseGroupsById = new Map<string, { meta: CourseAssignmentMeta; assignments: Assignment[] }>();
        const standaloneAssignments: Assignment[] = [];
        for (const assignment of roomAssignments) {
          const meta = courseAssignmentMeta(assignment);
          if (!meta) { standaloneAssignments.push(assignment); continue; }
          const key = `${meta.id}:${meta.revision}`;
          const group = courseGroupsById.get(key) ?? { meta, assignments: [] };
          group.assignments.push(assignment);
          courseGroupsById.set(key, group);
        }
        const courseGroups = [...courseGroupsById.values()].map(group => ({ ...group, assignments: group.assignments.sort((a, b) => (courseAssignmentMeta(a)?.step ?? 0) - (courseAssignmentMeta(b)?.step ?? 0)) }));
        const inviteForRoom = inviteNotice?.classroomId === classroom.id;
        const renderAssignment = (assignment: Assignment, localSubmissions: Submission[] = []) => {
          const assignmentSubmissions = submissions.filter((item) => item.assignment_id === assignment.id);
          const localSubmission = localSubmissions.find(item => item.assignment_id === assignment.id && item.user_id === user.id);
          const queuedSubmission = pendingCourseSubmissions.find(item => item.assignment_id === assignment.id && item.user_id === user.id);
          const ownSubmission = queuedSubmission ?? localSubmission ?? submissions.find((item) => item.assignment_id === assignment.id && item.user_id === user.id);
          const scoredReads = assignmentSubmissions.map(item => sightReadingResult(item.note)).filter((item): item is NonNullable<ReturnType<typeof sightReadingResult>> => item !== null);
          const matchingTargetReads = assignment.course_target_invalid ? [] : assignment.course_target
            ? assignmentSubmissions.map(item => matchingCourseReadingResult(item.note, assignment.course_target!)).filter((item): item is SightReadingResult => item !== null)
            : scoredReads;
          const averageReadingAccuracy = matchingTargetReads.length ? Math.round(matchingTargetReads.reduce((sum, item) => sum + item.accuracy, 0) / matchingTargetReads.length) : null;
          const sharedSightReports = matchingTargetReads.filter(item => item.classification === "reading" && item.report);
          const reportLines = sharedSightReports.flatMap(item => item.report ?? []);
          const classVoiceReport = SIGHT_VOICES.map(voice => {
            const rows = reportLines.filter(row => row.voice === voice);
            const expected = rows.reduce((sum, row) => sum + row.expected, 0);
            const misses = rows.reduce((sum, row) => sum + row.misses, 0);
            return { voice, expected, misses, extras: rows.reduce((sum, row) => sum + row.extras, 0), early: rows.reduce((sum, row) => sum + row.early, 0), late: rows.reduce((sum, row) => sum + row.late, 0), accuracy: expected ? Math.round((expected - misses) * 100 / expected) : null };
          }).filter(row => row.expected || row.extras);
          const classBarReport = [...new Set(reportLines.map(row => row.bar))].sort((a, b) => a - b).map(bar => {
            const rows = reportLines.filter(row => row.bar === bar);
            return { bar, expected: rows.reduce((sum, row) => sum + row.expected, 0), misses: rows.reduce((sum, row) => sum + row.misses, 0), extras: rows.reduce((sum, row) => sum + row.extras, 0), early: rows.reduce((sum, row) => sum + row.early, 0), late: rows.reduce((sum, row) => sum + row.late, 0) };
          });
          const classRhythmReport = [...new Set(matchingTargetReads.filter(item => item.classification === "reading" && item.rhythm).map(item => item.rhythm!))].sort().map(rhythm => {
            const rows = matchingTargetReads.filter(item => item.classification === "reading" && item.rhythm === rhythm);
            return { rhythm, count: rows.length, average: Math.round(rows.reduce((sum, item) => sum + item.accuracy, 0) / rows.length) };
          });
          const sharedEarScores = assignmentSubmissions.map(item => earScoreSummary(item.note)).filter((item): item is EarScoreSummary => item !== null);
          const averageEarScore = sharedEarScores.length ? Math.round(sharedEarScores.reduce((sum, item) => sum + item.average, 0) / sharedEarScores.length) : null;
          const path = assignment.activity as (typeof activities)[number][0];
          const activityName = activities.find(([activityPath]) => activityPath === path)?.[1] ?? "Practice";
          const assignmentHref = assignment.course_target ? `/sight-reading?courseAssignment=${encodeURIComponent(assignment.id)}` : path;
          const ownReading = ownSubmission && assignment.course_target ? sightReadingResult(ownSubmission.note) : null;
          const targetMetForLearner = assignment.course_target ? ownSubmission?.course_target_met === true : Boolean(ownSubmission);
          return <li key={assignment.id}>
            <strong>{assignment.title}</strong><p>{activityName}{assignment.due_at ? ` · Due ${new Date(`${assignment.due_at}T00:00:00`).toLocaleDateString()}` : ""}</p>
            {assignment.instructions && <p>{assignment.instructions}</p>}
            {assignment.course_target && <p className="teacher-classroom-reading-summary">Target · {assignment.course_target.title} · {assignment.course_target.level} · {assignment.course_target.meter} · {assignment.course_target.bpm} BPM · at least {assignment.course_target.minimumAccuracy}% first-reading accuracy.</p>}
            {assignment.course_target_invalid && <p role="alert">This course step’s score target is invalid. Ask the teacher to republish it before submitting a completion.</p>}
            {assignment.course_target && isOwner && <p className="teacher-classroom-reading-summary">Course target · {assignmentSubmissions.filter(item => item.course_target_met === true).length}/{roomMembers.length} met{averageReadingAccuracy === null ? " · no matching result codes" : ` · ${averageReadingAccuracy}% average accuracy`}</p>}
            {!assignment.course_target && !assignment.course_target_invalid && assignment.activity === "/sight-reading" && <p className="teacher-classroom-reading-summary">Class status · {assignmentSubmissions.length}/{roomMembers.length} submitted{averageReadingAccuracy === null ? " · no result codes shared" : ` · ${averageReadingAccuracy}% average across ${scoredReads.length} shared result${scoredReads.length === 1 ? "" : "s"}`}</p>}
            {isOwner && classRhythmReport.length > 0 && <details className="teacher-classroom-reading-summary"><summary>Class first-read accuracy by rhythm</summary><div className="teacher-classroom-table"><table><caption>Accuracy across submitted first reads</caption><thead><tr><th>Rhythm</th><th>Average</th><th>First reads</th></tr></thead><tbody>{classRhythmReport.map(row => <tr key={row.rhythm}><th>{row.rhythm}</th><td>{row.average}%</td><td>{row.count}</td></tr>)}</tbody></table></div></details>}
            {isOwner && sharedSightReports.length > 0 && <details className="teacher-classroom-reading-summary"><summary>Opt-in sight-reading breakdown · {sharedSightReports.length} first-read reports</summary><p>Combined only from learners who included the optional report. Timing and note-level events remain private.</p><div className="teacher-classroom-table"><table><caption>Class misses and extras by drum voice</caption><thead><tr><th>Voice</th><th>Expected</th><th>Accuracy</th><th>Misses</th><th>Extras</th><th>Early</th><th>Late</th></tr></thead><tbody>{classVoiceReport.map(row => <tr key={row.voice}><th>{row.voice}</th><td>{row.expected}</td><td>{row.accuracy === null ? "—" : `${row.accuracy}%`}</td><td>{row.misses}</td><td>{row.extras}</td><td>{row.early}</td><td>{row.late}</td></tr>)}</tbody></table></div><div className="teacher-classroom-table"><table><caption>Class errors by measure</caption><thead><tr><th>Measure</th><th>Expected</th><th>Misses</th><th>Extras</th><th>Early</th><th>Late</th></tr></thead><tbody>{classBarReport.map(row => <tr key={row.bar}><th>{row.bar}</th><td>{row.expected}</td><td>{row.misses}</td><td>{row.extras}</td><td>{row.early}</td><td>{row.late}</td></tr>)}</tbody></table></div></details>}
            {assignment.activity === "/ear-training" && <p className="teacher-classroom-reading-summary">Class status · {assignmentSubmissions.length}/{roomMembers.length} submitted{averageEarScore === null ? " · no Ear Training summaries shared" : ` · ${averageEarScore}% average across ${sharedEarScores.length} learner${sharedEarScores.length === 1 ? "" : "s"} who opted in`}</p>}
            <Link href={assignmentHref} onClick={event => { if (!stageReadingTarget(assignment)) event.preventDefault(); }}>Open {assignment.course_target ? "assigned reading" : activityName}</Link>
            {isOwner && <button type="button" className="button-secondary" onClick={() => void deleteAssignment(assignment)} disabled={busy}>Delete assignment</button>}
            {isOwner ? <ul className="teacher-classroom-submissions">{assignmentSubmissions.map((submission) => { const read = sightReadingResult(submission.note); const ear = earScoreSummary(submission.note); const note = visibleSubmissionNote(submission.note); return <li key={submission.user_id}><strong>{roomMembers.find((member) => member.user_id === submission.user_id)?.display_name ?? "Learner"}</strong><span>{submission.course_target_met === true ? "Target met" : submission.course_target_met === false ? "Target not met yet" : "Submitted"} · {new Date(submission.submitted_at).toLocaleString()}</span>{read && <p>Sight reading · {read.accuracy}% accuracy · {read.score} score{read.level ? ` · ${read.level}` : ""}{read.meter ? ` · ${read.meter}` : ""}{read.rhythm ? ` · ${read.rhythm}` : ""}{read.bpm ? ` · ${read.bpm} BPM` : ""}</p>}{ear && <p>Ear Training · {ear.average}% recent average · {ear.best}% best · {ear.count} unassisted scores shared</p>}{note && <p>{note}</p>}</li>; })}{!assignmentSubmissions.length && <li>No submissions yet.</li>}</ul>
            : <div className="teacher-classroom-submit">{ownSubmission && assignment.course_target && <p role="status">{ownSubmission.course_target_met ? "Course target met" : `Attempt saved · ${ownReading?.accuracy ?? "—"}% accuracy; target is ${assignment.course_target.minimumAccuracy}%.`}{queuedSubmission ? " · Waiting to sync" : ""}</p>}<label>{assignment.course_target ? "First-reading result code" : "Completion note (optional)"}<textarea value={submissionDrafts[assignment.id] ?? visibleSubmissionNote(ownSubmission?.note ?? "")} onChange={(event) => setSubmissionDrafts((current) => ({ ...current, [assignment.id]: event.target.value }))} maxLength={assignment.activity === "/sight-reading" ? 70000 : assignment.activity === "/ear-training" ? 360 : 500} rows={2} placeholder={assignment.course_target || assignment.activity === "/sight-reading" ? "Paste a DH-SUB1 result code to share your score." : undefined} /></label>{assignment.activity === "/ear-training" && <><label className="teacher-report-consent"><input type="checkbox" checked={shareEarScores[assignment.id] ?? Boolean(earScoreSummary(ownSubmission?.note ?? ""))} onChange={(event) => setShareEarScores((current) => ({ ...current, [assignment.id]: event.target.checked }))} /> Share my five most recent unassisted Ear Training scores with this classroom teacher.</label><small>Only the recent scores, their average, best, and count are shared. Timing details and practice history stay private. Uncheck this box and update the completion to remove the summary.</small></> }<button type="button" onClick={() => void submitCompletion(assignment)} disabled={busy}>{queuedSubmission ? "Update saved attempt" : ownSubmission ? assignment.course_target ? "Update scored attempt" : "Update completion" : assignment.course_target ? "Check and share result" : "Mark complete and share"}</button>{ownSubmission && !queuedSubmission && <span>Shared {new Date(ownSubmission.submitted_at).toLocaleString()}</span>}</div>}
          </li>;
        };
        return <article className="teacher-classroom-card" key={classroom.id}>
          <div className="teacher-classroom-heading"><div><h3>{classroom.name}</h3><p>{isOwner ? `Teacher · ${roomMembers.length} learner${roomMembers.length === 1 ? "" : "s"}` : `Learner · ${ownMembership?.display_name ?? "member"}`}</p></div>
            {isOwner ? <div className="teacher-classroom-actions"><button type="button" onClick={() => void rotateInvite(classroom)} disabled={busy}>Create new invite code</button><button type="button" className="button-secondary" onClick={() => void deleteClassroom(classroom)} disabled={busy}>Delete classroom</button></div> : <button type="button" className="button-secondary" onClick={() => void leaveClassroom(classroom)} disabled={busy}>Leave classroom</button>}
          </div>
          <EarTrainingClassroomLive classroomId={classroom.id} />
          {inviteForRoom && <p>The invite code is displayed above. Rotating the code invalidates the old one.</p>}
          {isOwner && <>
            <details className="teacher-classroom-members"><summary>Learners · {roomMembers.length}</summary>{roomMembers.length ? <ul>{roomMembers.map((member) => <li key={member.user_id}><span>{member.display_name}</span><button type="button" className="button-secondary" onClick={() => void removeMember(classroom, member)} disabled={busy}>Remove</button></li>)}</ul> : <p>No learners have joined.</p>}</details>
            <details className="teacher-course-builder">
              <summary>Build a sequenced course</summary>
              <p>Arrange 2–{TEACHER_COURSE_MAX_STEPS} activities into an ordered course. Publishing creates numbered classroom assignments, so learners can complete and submit each step separately. Templates and audio stay on this device unless you download and share a JSON template yourself.</p>
              <div className="teacher-classroom-assignment-form">
                <label>Saved course templates on this device<select value={courseId} onChange={event => loadCourseTemplate(event.target.value)}><option value="">New course</option>{coursePacks.map(pack => <option key={pack.id} value={pack.id}>{pack.title} · v{pack.revision}</option>)}</select></label>
                <div className="teacher-classroom-actions"><button type="button" className="button-secondary" onClick={startNewCourse} disabled={busy}>New course</button><button type="button" className="button-secondary" onClick={() => courseImportInput.current?.click()} disabled={busy}>Import JSON template</button><button type="button" className="button-secondary" onClick={downloadCourseTemplate} disabled={busy}>Download JSON template</button>{courseId && <button type="button" className="button-secondary" onClick={deleteCourseTemplate} disabled={busy}>Remove local template</button>}<input ref={courseImportInput} type="file" accept="application/json,.json" hidden aria-label="Import teacher course JSON template" onChange={event => { const file = event.target.files?.[0]; void importCourseTemplate(file); event.target.value = ""; }} /></div>
                <label>Course title<input value={courseTitle} onChange={event => setCourseTitle(event.target.value)} maxLength={80} required /></label>
                <label>Course overview<textarea value={courseSummary} onChange={event => setCourseSummary(event.target.value)} maxLength={500} rows={2} /></label>
                {courseSteps.map((step, index) => <fieldset className="teacher-course-step" key={step.id}>
                  <legend>Step {index + 1} of {courseSteps.length}</legend>
                  <label>Step title<input value={step.title} onChange={event => setCourseSteps(current => current.map(item => item.id === step.id ? { ...item, title: event.target.value } : item))} maxLength={80} required /></label>
                  <label>Activity<select value={step.activity} onChange={event => setCourseSteps(current => current.map(item => item.id === step.id ? { ...item, activity: event.target.value as TeacherCourseActivity, ...(event.target.value === "/sight-reading" ? {} : { sightReadingAssignmentCode: undefined }) } : item))}>{activities.map(([path, label]) => <option key={path} value={path}>{label}</option>)}</select></label>
                  <label>Instructions<textarea value={step.instructions} onChange={event => setCourseSteps(current => current.map(item => item.id === step.id ? { ...item, instructions: event.target.value } : item))} maxLength={1000} rows={2} /></label>
                  <label>Success criteria<textarea value={step.successCriteria} onChange={event => setCourseSteps(current => current.map(item => item.id === step.id ? { ...item, successCriteria: event.target.value } : item))} maxLength={400} rows={2} placeholder="Describe what a learner should be able to play or explain." /></label>
                  {step.activity === "/sight-reading" && <><label>Exact scored reading exercise code<textarea value={step.sightReadingAssignmentCode ?? ""} onChange={event => setCourseSteps(current => current.map(item => item.id === step.id ? { ...item, sightReadingAssignmentCode: event.target.value.trim() || undefined } : item))} maxLength={25000} rows={3} placeholder="Paste a DH-SA1 assignment code created in Sight Reading." /></label><small>Create a seeded assignment in <Link href="/sight-reading">Sight Reading</Link>. Its meter, level, tempo, and minimum accuracy become this step’s measurable target.</small>{step.sightReadingAssignmentCode && (() => { const target = parseTeacherCourseReadingTarget(step.sightReadingAssignmentCode); return target ? <p>Target · {target.title} · {target.level} · {target.meter} · {target.bpm} BPM · at least {target.minimumAccuracy}% first-reading accuracy.</p> : <p role="alert">This code is invalid. Paste a complete DH-SA1 assignment code.</p>; })()}</>}
                  <div className="teacher-classroom-actions"><button type="button" className="button-secondary" onClick={() => moveCourseStep(index, -1)} disabled={busy || index === 0}>Move up</button><button type="button" className="button-secondary" onClick={() => moveCourseStep(index, 1)} disabled={busy || index === courseSteps.length - 1}>Move down</button><button type="button" className="button-secondary" onClick={() => setCourseSteps(current => current.length > 1 ? current.filter(item => item.id !== step.id) : current)} disabled={busy || courseSteps.length <= 1}>Remove step</button></div>
                </fieldset>)}
                <div className="teacher-classroom-actions"><button type="button" className="button-secondary" onClick={() => setCourseSteps(current => current.length < TEACHER_COURSE_MAX_STEPS ? [...current, { id: crypto.randomUUID(), title: "", activity: "/learn", instructions: "", successCriteria: "" }] : current)} disabled={busy || courseSteps.length >= TEACHER_COURSE_MAX_STEPS}>Add course step</button><label>Due date for all steps<input type="date" value={courseDueAt} onChange={event => setCourseDueAt(event.target.value)} /></label></div>
                <div className="teacher-classroom-actions"><button type="button" className="button-secondary" onClick={saveCourseTemplate} disabled={busy}>Save reusable template</button><button type="button" onClick={() => void publishCourse(classroom)} disabled={busy || !courseTitle.trim() || courseSteps.length < 2}>Publish course to this classroom</button></div>
              </div>
            </details>
            <form className="teacher-classroom-assignment-form" onSubmit={(event) => void createAssignment(event, classroom)}>
              <h4>Assign work</h4>
              <label>Assignment title<input value={assignmentTitle} onChange={(event) => setAssignmentTitle(event.target.value)} maxLength={100} required /></label>
              <label>Activity<select value={assignmentActivity} onChange={(event) => setAssignmentActivity(event.target.value)}>{activities.map(([path, label]) => <option key={path} value={path}>{label}</option>)}</select></label>
              <label>Instructions<textarea value={assignmentInstructions} onChange={(event) => setAssignmentInstructions(event.target.value)} maxLength={1000} rows={2} placeholder={assignmentActivity === "/sight-reading" ? "Optional: paste a DH-SA1 exercise code for a shared seeded exercise." : undefined} /></label>
              {assignmentActivity === "/sight-reading" && <small>For a shared exercise, paste its DH-SA1 code here. Learners can open the exercise, then paste their DH-SUB1 result into the class completion note.</small>}
              <label>Due date<input type="date" value={assignmentDueAt} onChange={(event) => setAssignmentDueAt(event.target.value)} /></label>
              <button type="submit" disabled={busy || !assignmentTitle.trim()}>Publish assignment</button>
            </form>
          </>}
          <h4>Courses and assignments · {roomAssignments.length}</h4>
          {roomAssignments.length ? <ul className="teacher-classroom-assignment-list">
            {courseGroups.map(({ meta, assignments: courseAssignments }) => {
              const courseSteps = courseAssignments.map(assignment => ({ assignment, meta: courseAssignmentMeta(assignment) })).sort((a, b) => (a.meta?.step ?? 0) - (b.meta?.step ?? 0));
              const savedOffline = offlineCoursePacks.some(course => course.classroom_id === classroom.id && course.course_id === meta.id && course.course_revision === meta.revision);
              const isComplete = (assignment: Assignment, submission?: Submission) => assignment.course_target_invalid ? false : assignment.course_target ? submission?.course_target_met === true : Boolean(submission);
              const ownStepSubmissions = courseAssignments.map(assignment => pendingCourseSubmissions.find(item => item.assignment_id === assignment.id && item.user_id === user.id) ?? submissions.find(item => item.assignment_id === assignment.id && item.user_id === user.id));
              const learnerCompleteCount = courseAssignments.filter((assignment, index) => isComplete(assignment, ownStepSubmissions[index])).length;
              const nextAssignment = courseAssignments.find((assignment, index) => !isComplete(assignment, ownStepSubmissions[index]));
              const learnerContinueHref = nextAssignment?.course_target ? `/sight-reading?courseAssignment=${encodeURIComponent(nextAssignment.id)}` : nextAssignment?.activity ?? "/learn";
              const learnerProgress = roomMembers.length ? roomMembers.map(member => {
                const done = courseAssignments.filter(assignment => isComplete(assignment, submissions.find(item => item.assignment_id === assignment.id && item.user_id === member.user_id))).length;
                return done / Math.max(1, courseAssignments.length);
              }) : [];
              const averageProgress = learnerProgress.length ? Math.round(learnerProgress.reduce((sum, value) => sum + value, 0) / learnerProgress.length * 100) : 0;
              const completeLearners = learnerProgress.filter(value => value >= 1).length;
              return <li className="teacher-classroom-course" key={`${meta.id}:${meta.revision}`}>
                <div className="teacher-classroom-course-heading"><strong>{meta.title} · v{meta.revision}</strong><span>{courseAssignments.length} steps</span></div>
                {isOwner ? <><p className="teacher-classroom-reading-summary">Class progress · {averageProgress}% of steps complete on average · {completeLearners}/{roomMembers.length} learners finished the course.</p><details><summary>Step progress and learning evidence</summary><ol>{courseSteps.map(({ assignment, meta: stepMeta }) => {
                  const results = submissions.filter(item => item.assignment_id === assignment.id);
                  const complete = results.filter(item => !assignment.course_target_invalid && (assignment.course_target ? item.course_target_met === true : true)).length;
                  const reads = assignment.course_target_invalid || assignment.activity !== "/sight-reading" ? [] : assignment.course_target
                    ? results.map(item => matchingCourseReadingResult(item.note, assignment.course_target!)).filter((item): item is SightReadingResult => item !== null)
                    : results.map(item => sightReadingResult(item.note)).filter((item): item is SightReadingResult => item !== null);
                  const averageAccuracy = reads.length ? Math.round(reads.reduce((sum, item) => sum + item.accuracy, 0) / reads.length) : null;
                  return <li key={assignment.id}>Step {stepMeta?.step ?? 0} · {assignment.title.replace(/^.*? · \d+\/\d+ · /, "")} · {complete}/{roomMembers.length} complete{averageAccuracy !== null ? ` · ${averageAccuracy}% average accuracy across ${reads.length} results` : ""}</li>;
                })}</ol></details></>
                  : <><p>{learnerCompleteCount}/{courseAssignments.length} steps complete{nextAssignment?.due_at ? ` · Next due ${new Date(`${nextAssignment.due_at}T00:00:00`).toLocaleDateString()}` : ""}</p>{nextAssignment ? <Link className="button" href={learnerContinueHref} onClick={event => { if (!stageReadingTarget(nextAssignment)) event.preventDefault(); }}>Continue · Step {courseAssignmentMeta(nextAssignment)?.step ?? 1}: {nextAssignment.title.replace(/^.*? · \d+\/\d+ · /, "")}</Link> : <p role="status">Course complete.</p>}<button type="button" className="button-secondary" onClick={() => saveCourseForOffline(classroom, meta, courseAssignments)}>{savedOffline ? "Refresh saved offline course" : "Save course for offline use"}</button></>}
                <details><summary>View {courseAssignments.length} course steps</summary><ul className="teacher-classroom-assignment-list">{courseAssignments.map(assignment => renderAssignment(assignment))}</ul></details>
              </li>;
            })}
            {standaloneAssignments.map(assignment => renderAssignment(assignment))}
          </ul> : <p>No assignments yet.</p>}
        </article>;
      })}
      {offlineCoursePacks.length > 0 && <section className="teacher-offline-course-packs" aria-labelledby="teacher-offline-courses-title">
        <h3 id="teacher-offline-courses-title">Saved courses on this device</h3>
        <p>Course directions, assigned reading scores, and your own saved submissions are stored locally. The activity pages open without a connection when the core offline app download is available. <Link href="/progress">Open Progress to download the core offline pages.</Link></p>
        {offlineCoursePacks.map(course => {
          const courseAssignments = [...course.assignments].sort((a, b) => a.course_step - b.course_step);
          const completedCount = courseAssignments.filter(assignment => {
            const submission = pendingCourseSubmissions.find(item => item.assignment_id === assignment.id && item.user_id === user.id) ?? course.submissions.find(item => item.assignment_id === assignment.id && item.user_id === user.id);
            return assignment.course_target ? submission?.course_target_met === true : Boolean(submission);
          }).length;
          return <article className="teacher-classroom-course" key={`${course.classroom_id}:${course.course_id}:${course.course_revision}`}>
            <div className="teacher-classroom-course-heading"><strong>{course.course_title} · v{course.course_revision}</strong><span>{course.classroom_name}</span></div>
            <p>{completedCount}/{courseAssignments.length} steps complete · Saved {new Date(course.saved_at).toLocaleDateString()}</p>
            <ol className="teacher-offline-course-steps">{courseAssignments.map(cached => {
              const assignment = cached as Assignment;
              const queued = pendingCourseSubmissions.find(item => item.assignment_id === assignment.id && item.user_id === user.id);
              const ownSubmission = queued ?? course.submissions.find(item => item.assignment_id === assignment.id && item.user_id === user.id);
              const target = assignment.course_target;
              const href = target ? `/sight-reading?courseAssignment=${encodeURIComponent(assignment.id)}` : assignment.activity;
              return <li key={assignment.id}>
                <strong>Step {assignment.course_step} · {assignment.title.replace(/^.*? · \d+\/\d+ · /, "")}</strong>
                {assignment.due_at && <span>Due {new Date(`${assignment.due_at}T00:00:00`).toLocaleDateString()}</span>}
                {assignment.instructions && <p>{assignment.instructions}</p>}
                {target && <p>{target.level} · {target.meter} · {target.bpm} BPM · target {target.minimumAccuracy}% first-reading accuracy.</p>}
                <Link href={href} onClick={event => { if (!stageReadingTarget(assignment)) event.preventDefault(); }}>Open {target ? "assigned reading" : activities.find(([path]) => path === assignment.activity)?.[1] ?? "activity"}</Link>
                <label>{target ? "First-reading result code" : "Completion note (optional)"}<textarea maxLength={500} rows={2} value={submissionDrafts[assignment.id] ?? visibleSubmissionNote(ownSubmission?.note ?? "")} onChange={event => setSubmissionDrafts(current => ({ ...current, [assignment.id]: event.target.value }))} placeholder={target ? "Paste the DH-SUB1 code from this assigned reading." : undefined} /></label>
                {ownSubmission && <p role="status">{target ? ownSubmission.course_target_met ? "Target met" : "Attempt saved · target not met yet" : "Completion saved"}{queued ? " · Waiting to sync" : ""}</p>}
                <button type="button" onClick={() => void submitCompletion(assignment)} disabled={busy}>{queued ? "Update saved result" : ownSubmission ? "Update result" : target ? "Check and save result" : "Save completion"}</button>
              </li>;
            })}</ol>
            <button type="button" className="button-secondary" onClick={() => deleteOfflineCourse(course)} disabled={busy}>Remove offline course</button>
          </article>;
        })}
      </section>}
    </> : <p>Sign in with the existing account panel to access your classrooms. You can leave classroom membership at any time.</p>}
    <p className="teacher-classroom-note">Classroom membership requires an explicit confirmation. The app records consent time, but it cannot verify a learner’s age or guardian permission. Teachers can remove members; removal deletes that learner’s classroom submissions.</p>
    <p role="status" aria-live="polite">{message || (loading ? "Loading classroom data…" : "")}</p>
  </details>;
}
