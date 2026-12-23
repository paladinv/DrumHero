"use client";

import { useEffect, useMemo, useState } from "react";
import { IMPROVISATION_GOALS_KEY, improvisationPhraseSettings, repeatPhraseSettings, type ImprovisationSettings, type ImprovisationSummary } from "@/lib/improvisation";
import { learnerStorageKey } from "@/lib/learner-profiles";
import { useLocalization } from "./LocalizationProvider";
import styles from "./ImprovisationStudio.module.css";

type Metric = "timing" | "backbeat" | "entry" | "space" | "voices";
type Goal = { id: string; metric: Metric; target: number; createdAt: string };
const metricLabel: Record<Metric, string> = { timing: "Timing distance", backbeat: "Backbeat coverage", entry: "Beat-one entry", space: "Requested rests", voices: "Allowed voices" };
const defaultTarget: Record<Metric, number> = { timing: 50, backbeat: 80, entry: 100, space: 0, voices: 95 };

function sessionMetric(session: ImprovisationSummary, metric: Metric): number | null {
  if (session.input === "unscored" || !session.phrases.length) return null;
  if (metric === "timing") {
    const values = session.phrases.flatMap(phrase => phrase.timingDistanceMs === null ? [] : [phrase.timingDistanceMs]);
    return values.length ? Math.round(values.reduce((sum, value) => sum + value, 0) / values.length) : null;
  }
  if (metric === "backbeat") {
    const matches = session.phrases.reduce((sum, phrase) => sum + (phrase.backbeats?.matched ?? 0), 0), targets = session.phrases.reduce((sum, phrase) => sum + (phrase.backbeats?.total ?? 0), 0);
    return targets ? Math.round(matches * 100 / targets) : null;
  }
  if (metric === "entry") {
    const requested = session.phrases.filter(phrase => improvisationPhraseSettings(session.settings, phrase.phrase).entry !== "none");
    return requested.length ? Math.round(requested.filter(phrase => phrase.entryOffsetMs !== null).length * 100 / requested.length) : null;
  }
  if (metric === "space") {
    const values = session.phrases.flatMap(phrase => phrase.restViolations === null ? [] : [phrase.restViolations]);
    return values.length ? values.reduce((sum, value) => sum + value, 0) : null;
  }
  const values = session.phrases.flatMap(phrase => phrase.voiceCompliance === null ? [] : [phrase.voiceCompliance]);
  return values.length ? Math.round(values.reduce((sum, value) => sum + value, 0) / values.length) : null;
}

function achieved(metric: Metric, value: number, target: number) {
  return metric === "timing" || metric === "space" ? value <= target : value >= target;
}

function practiceSettings(session: ImprovisationSummary | undefined, metric: Metric): ImprovisationSettings | null {
  if (!session) return null;
  const settings = repeatPhraseSettings(session.settings, Math.max(0, session.phrases.length - 1), metric === "timing");
  if (metric === "timing") return { ...settings, density: "sparse", prompt: "free", challenge: "none" };
  if (metric === "backbeat") return { ...settings, prompt: "backbeat", challenge: "none" };
  if (metric === "entry") return { ...settings, entry: settings.entry === "none" ? "kick" : settings.entry, challenge: "none" };
  if (metric === "space") return { ...settings, prompt: "space", challenge: "none" };
  return { ...settings, prompt: "two-voices", entry: settings.entry === "kick" || settings.entry === "snare" || settings.entry === "none" ? settings.entry : "kick", challenge: "none" };
}

export function ImprovisationGoals({ profileId, history, disabled, onPractice }: { profileId: string; history: ImprovisationSummary[]; disabled: boolean; onPractice: (settings: ImprovisationSettings) => void }) {
  const { t } = useLocalization();
  const storageKey = learnerStorageKey(IMPROVISATION_GOALS_KEY, profileId);
  const [goals, setGoals] = useState<Goal[]>([]), [loadedKey, setLoadedKey] = useState("");
  const [metric, setMetric] = useState<Metric>("timing"), [target, setTarget] = useState(defaultTarget.timing);
  const scored = useMemo(() => history.filter(session => session.input !== "unscored"), [history]);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        const data: unknown = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
        setGoals(Array.isArray(data) ? data.flatMap((item: unknown) => {
          if (!item || typeof item !== "object") return [];
          const value = item as Partial<Goal>;
          return typeof value.id === "string" && ["timing", "backbeat", "entry", "space", "voices"].includes(value.metric ?? "") && Number.isFinite(value.target) && typeof value.createdAt === "string" ? [{ id: value.id, metric: value.metric as Metric, target: value.target!, createdAt: value.createdAt }] : [];
        }).slice(-8) : []);
      } catch { setGoals([]); }
      setLoadedKey(storageKey);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [storageKey]);
  useEffect(() => {
    if (loadedKey !== storageKey) return;
    try { localStorage.setItem(storageKey, JSON.stringify(goals.slice(-8))); } catch { /* Goals remain available for this visit. */ }
  }, [goals, loadedKey, storageKey]);

  const setMetricValue = (value: string) => { const next = value as Metric; setMetric(next); setTarget(defaultTarget[next]); };
  const addGoal = () => {
    if (goals.some(goal => goal.metric === metric) || goals.length >= 8) return;
    setGoals(current => [...current, { id: crypto.randomUUID(), metric, target, createdAt: new Date().toISOString() }]);
  };
  const description = (goal: Goal) => {
    if (goal.metric === "timing") return t("Mean timing distance at or below {target} ms", { target: goal.target });
    if (goal.metric === "backbeat") return t("Backbeat coverage at or above {target}%", { target: goal.target });
    if (goal.metric === "entry") return t("Beat-one entry in at least {target}% of phrases", { target: goal.target });
    if (goal.metric === "space") return t("No more than {target} hits during requested rests", { target: goal.target });
    return t("Allowed-voice compliance at or above {target}%", { target: goal.target });
  };

  return <section className="card" aria-label={t("Personal practice goals")}>
    <h2>{t("Personal practice goals")}</h2>
    <p>{t("Set targets for observable practice evidence. Goals summarize timing and musical constraints; they do not rank creativity.")}</p>
    <div className={styles.settings}>
      <label>{t("Goal measure")}<select value={metric} disabled={disabled || goals.length >= 8} onChange={event => setMetricValue(event.target.value)}>{Object.entries(metricLabel).map(([value, label]) => <option value={value} key={value} disabled={goals.some(goal => goal.metric === value)}>{t(label)}</option>)}</select></label>
      <label>{t("Target")} · {metric === "timing" ? t("milliseconds") : metric === "space" ? t("hits") : "%"}<input type="number" min={metric === "timing" ? 10 : 0} max={metric === "timing" ? 125 : metric === "space" ? 32 : 100} step={metric === "timing" ? 5 : metric === "space" ? 1 : 5} value={target} disabled={disabled || goals.length >= 8} onChange={event => setTarget(Math.max(metric === "timing" ? 10 : 0, Math.min(metric === "timing" ? 125 : metric === "space" ? 32 : 100, Number(event.target.value) || 0)))} /></label>
      <button type="button" className="button-secondary" disabled={disabled || goals.length >= 8 || goals.some(goal => goal.metric === metric)} onClick={addGoal}>{t("Add goal")}</button>
    </div>
    {!goals.length ? <p>{t("Add a goal to track a clear practice target over recent scored sessions.")}</p> : <ul className={styles.history}>{goals.map(goal => {
      const recent = scored.slice(-10), observations = recent.map(session => ({ session, value: sessionMetric(session, goal.metric) })).filter((item): item is { session: ImprovisationSummary; value: number } => item.value !== null);
      const met = observations.filter(item => achieved(goal.metric, item.value, goal.target)).length, latest = scored.at(-1), latestValue = latest ? sessionMetric(latest, goal.metric) : null;
      const setup = practiceSettings(latest, goal.metric);
      return <li key={goal.id}><strong>{t(metricLabel[goal.metric])}</strong><p>{description(goal)} · {t("Met in {met} of {total} recent sessions", { met, total: observations.length })}</p><p>{latestValue === null ? t("No recent evidence for this measure") : t("Latest: {value}{unit}", { value: latestValue, unit: goal.metric === "timing" ? " ms" : goal.metric === "space" ? " hits" : "%" })}</p><div className={styles.transport}><button type="button" className="button-secondary" disabled={disabled || !setup} onClick={() => setup && onPractice(setup)}>{t("Practice this goal")}</button><button type="button" className="button-secondary" disabled={disabled} onClick={() => setGoals(current => current.filter(item => item.id !== goal.id))}>{t("Delete goal")}</button></div></li>;
    })}</ul>}
  </section>;
}
