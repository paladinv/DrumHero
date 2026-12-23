"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { IMPROVISATION_REVIEW_QUEUE_KEY, improvisationPhraseSettings, repeatPhraseSettings, type ImprovisationSettings, type ImprovisationSummary } from "@/lib/improvisation";
import { learnerStorageKey } from "@/lib/learner-profiles";
import { useLocalization } from "./LocalizationProvider";
import styles from "./ImprovisationStudio.module.css";

type Focus = "timing" | "entry" | "backbeat" | "voices" | "space" | "challenge" | "dynamics" | "reflection";
type ReviewSchedule = { id: string; attempts: number; successes: number; lapses: number; nextDueAt: number };
type QueueItem = { id: string; session: ImprovisationSummary; phrase: number; reason: string; focus: Focus; priority: number; attempts: number; dueAt: number };
type PendingReview = { id: string; focus: Focus; startedAt: number; priorIds: Set<string> };
const DAY_MS = 24 * 60 * 60 * 1000;
function currentTimestamp() { return Date.now(); }

function buildQueue(history: ImprovisationSummary[], dismissed: Set<string>, schedule: ReviewSchedule[], t: (text: string, values?: Record<string, string | number>) => string): QueueItem[] {
  const items: QueueItem[] = [];
  const scheduleById = new Map(schedule.map(item => [item.id, item]));
  for (const session of [...history].reverse().filter(item => item.input !== "unscored").slice(0, 15)) {
    session.phrases.forEach(phrase => {
      const phraseSettings = improvisationPhraseSettings(session.settings, phrase.phrase);
      const add = (focus: Focus, priority: number, reason: string) => {
        const id = `${session.id}:${phrase.phrase}:${focus}`;
        const saved = scheduleById.get(id);
        if (!dismissed.has(id)) items.push({ id, session, phrase: phrase.phrase, reason, focus, priority, attempts: saved?.attempts ?? 0, dueAt: saved?.nextDueAt ?? Date.parse(session.playedAt) + DAY_MS });
      };
      const threshold = Math.min(50, 60000 / phraseSettings.bpm / 12);
      if (phrase.challenge && phrase.challenge.matched < phrase.challenge.total) add("challenge", 7, t("{matched} of {total} reference notes matched", { matched: phrase.challenge.matched, total: phrase.challenge.total }));
      if (phrase.restViolations) add("space", 6, t("{count} hits landed during requested rests", { count: phrase.restViolations }));
      if (phrase.backbeats && phrase.backbeats.matched < phrase.backbeats.total) add("backbeat", 6, t("Backbeat: {matched} of {total}", { matched: phrase.backbeats.matched, total: phrase.backbeats.total }));
      if (phraseSettings.entry !== "none" && phrase.entryOffsetMs === null) add("entry", 5, t("The requested beat-one entry was not captured"));
      if (phrase.voiceCompliance !== null && phrase.voiceCompliance < 100) add("voices", 4, t("Allowed drum voices: {percent}%", { percent: phrase.voiceCompliance }));
      if (phrase.dynamics?.velocityRange && phrase.dynamics.totalTransitions > 0 && phrase.dynamics.ascendingTransitions < phrase.dynamics.totalTransitions) add("dynamics", 4, t("Volume rose across {rising} of {total} bar transitions", { rising: phrase.dynamics.ascendingTransitions, total: phrase.dynamics.totalTransitions }));
      if (phrase.timingDistanceMs !== null && phrase.timingDistanceMs > threshold) add("timing", 3, t("Typical timing distance: {distance} ms", { distance: phrase.timingDistanceMs }));
      if (session.selfRating === "challenging" && phrase.phrase === session.phrases.at(-1)?.phrase) add("reflection", 3, t("You rated this session challenging; repeat one phrase at a comfortable tempo"));
    });
  }
  return items.sort((a, b) => a.dueAt - b.dueAt || b.priority - a.priority || b.session.playedAt.localeCompare(a.session.playedAt)).slice(0, 8);
}

function setupFor(item: QueueItem): ImprovisationSettings {
  const settings = repeatPhraseSettings(item.session.settings, item.phrase, item.focus === "timing" || item.focus === "reflection");
  if (item.focus === "timing") return { ...settings, density: "sparse", challenge: "none", entry: settings.entry };
  if (item.focus === "backbeat") return { ...settings, prompt: "backbeat", challenge: "none" };
  if (item.focus === "voices") return { ...settings, prompt: "two-voices", challenge: "none", entry: settings.entry === "kick" || settings.entry === "snare" || settings.entry === "none" ? settings.entry : "kick" };
  if (item.focus === "space") return { ...settings, prompt: "space", challenge: "none" };
  if (item.focus === "dynamics") return { ...settings, prompt: "dynamics", challenge: "none" };
  if (item.focus === "reflection") return { ...settings, challenge: "none", density: "sparse" };
  if (item.focus === "entry") return { ...settings, entry: improvisationPhraseSettings(item.session.settings, item.phrase).entry };
  return { ...settings, prompt: "free" };
}

function reviewPassed(session: ImprovisationSummary, focus: Focus) {
  const phrase = session.phrases.at(-1);
  if (!phrase) return false;
  if (focus === "timing") return phrase.timingDistanceMs !== null && phrase.timingDistanceMs <= Math.min(50, 60000 / session.settings.bpm / 12);
  if (focus === "entry") return phrase.entryOffsetMs !== null;
  if (focus === "backbeat") return Boolean(phrase.backbeats && phrase.backbeats.total > 0 && phrase.backbeats.matched / phrase.backbeats.total >= 0.8);
  if (focus === "voices") return phrase.voiceCompliance !== null && phrase.voiceCompliance >= 95;
  if (focus === "space") return phrase.restViolations === 0;
  if (focus === "challenge") return Boolean(phrase.challenge && phrase.challenge.total > 0 && phrase.challenge.matched / phrase.challenge.total >= 0.8);
  if (focus === "dynamics") return Boolean(phrase.dynamics && phrase.dynamics.totalTransitions > 0 && phrase.dynamics.ascendingTransitions >= Math.ceil(phrase.dynamics.totalTransitions / 2));
  return session.selfRating === "comfortable" || session.selfRating === "developing";
}

export function ImprovisationReviewQueue({ profileId, history, disabled, onPractice, onLoadSetup }: { profileId: string; history: ImprovisationSummary[]; disabled: boolean; onPractice: (settings: ImprovisationSettings) => void; onLoadSetup: (settings: ImprovisationSettings) => void }) {
  const { t, formatDate } = useLocalization();
  const storageKey = learnerStorageKey(IMPROVISATION_REVIEW_QUEUE_KEY, profileId);
  const scheduleKey = learnerStorageKey(`${IMPROVISATION_REVIEW_QUEUE_KEY}:schedule`, profileId);
  const [dismissed, setDismissed] = useState<string[]>(() => {
    if (typeof window === "undefined") return [];
    try {
      const value: unknown = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
      return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string").slice(-200) : [];
    } catch { return []; }
  });
  const [schedule, setSchedule] = useState<ReviewSchedule[]>(() => {
    if (typeof window === "undefined") return [];
    try {
      const value: unknown = JSON.parse(localStorage.getItem(scheduleKey) ?? "[]");
      return Array.isArray(value) ? value.flatMap((item: unknown) => {
        if (!item || typeof item !== "object") return [];
        const candidate = item as Partial<ReviewSchedule>;
        return typeof candidate.id === "string" && Number.isInteger(candidate.attempts) && candidate.attempts! >= 1 && Number.isFinite(candidate.nextDueAt) ? [{ id: candidate.id, attempts: candidate.attempts!, successes: Number.isInteger(candidate.successes) ? candidate.successes! : 0, lapses: Number.isInteger(candidate.lapses) ? candidate.lapses! : 0, nextDueAt: candidate.nextDueAt! }] : [];
      }).slice(-200) : [];
    } catch { return []; }
  });
  const pending = useRef<PendingReview | null>(null);
  const [reviewMessage, setReviewMessage] = useState("");
  const [now, setNow] = useState(0);
  useEffect(() => {
    const initial = window.setTimeout(() => setNow(currentTimestamp()), 0);
    const interval = window.setInterval(() => setNow(currentTimestamp()), 60_000);
    return () => { window.clearTimeout(initial); window.clearInterval(interval); };
  }, []);
  useEffect(() => {
    const attempt = pending.current;
    if (!attempt) return;
    if (currentTimestamp() - attempt.startedAt > 30 * 60 * 1000) { pending.current = null; return; }
    const completed = [...history].reverse().find(session => !attempt.priorIds.has(session.id) && Date.parse(session.playedAt) >= attempt.startedAt - 2000);
    if (!completed) return;
    if (attempt.focus === "reflection" && !completed.selfRating) return;
    pending.current = null;
    const passed = completed.input !== "unscored" && reviewPassed(completed, attempt.focus);
    const previous = schedule.find(entry => entry.id === attempt.id);
    const attempts = (previous?.attempts ?? 0) + 1, successes = passed ? (previous?.successes ?? 0) + 1 : 0, lapses = passed ? 0 : (previous?.lapses ?? 0) + 1;
    const intervalDays = passed ? successes === 1 ? 3 : successes === 2 ? 7 : 14 : 1;
    const next = [...schedule.filter(entry => entry.id !== attempt.id), { id: attempt.id, attempts, successes, lapses, nextDueAt: currentTimestamp() + intervalDays * DAY_MS }].slice(-200);
    setSchedule(next);
    try { localStorage.setItem(scheduleKey, JSON.stringify(next)); } catch { /* The current view still reports the result. */ }
    setReviewMessage(t(passed ? "Review passed. Next review in {days} days." : "Keep working on this focus. It is due again tomorrow.", { days: intervalDays }));
  }, [history, schedule, scheduleKey, t]);
  const dismissedSet = useMemo(() => new Set(dismissed), [dismissed]);
  const queue = useMemo(() => buildQueue(history, dismissedSet, schedule, t), [history, dismissedSet, schedule, t]);
  const dismiss = (id: string) => {
    const next = [...dismissed.filter(item => item !== id), id].slice(-200);
    setDismissed(next);
    try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* Dismissing remains available for this view. */ }
  };
  const practice = (item: QueueItem) => {
    pending.current = { id: item.id, focus: item.focus, startedAt: currentTimestamp(), priorIds: new Set(history.map(session => session.id)) };
    setReviewMessage("");
    onPractice(setupFor(item));
  };
  return <section className="card" aria-label={t("Practice review queue")}>
    <h2>{t("Practice review queue")}</h2>
    <p>{t("Recent scored sessions surface focused repeats from timing, requested targets, and challenging self-ratings. Reviews space out after each practice attempt. Creative choices are not ranked.")}</p>
    {reviewMessage && <p role="status" aria-live="polite">{reviewMessage}</p>}
    {!queue.length ? <p>{t("No review items are due. Complete a scored phrase to build this queue.")}</p> : <ul className={styles.history}>{queue.map(item => <li key={item.id}>
      <strong>{t("Phrase {phrase}", { phrase: item.phrase + 1 })}</strong> · {formatDate(new Date(item.session.playedAt), true)}{now > 0 && <> · {item.dueAt <= now ? t("Due now") : t("Next review: {date}", { date: formatDate(new Date(item.dueAt)) })}</>}<p>{item.reason}</p>
      <div className={styles.transport}><button type="button" className="button-secondary" disabled={disabled} onClick={() => practice(item)}>{t("Start focused repeat")}</button><button type="button" className="button-secondary" disabled={disabled} onClick={() => onLoadSetup(setupFor(item))}>{t("Adjust setup")}</button><button type="button" className="button-secondary" onClick={() => dismiss(item.id)}>{t("Dismiss review item")}</button></div>
    </li>)}</ul>}
  </section>;
}
