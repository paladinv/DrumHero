"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createDrumAudio, type DrumAudio } from "@/lib/audio";
import { EAR_GROOVE_STYLES, EAR_METERS, createEarExercise, earMeterGroupings, scoreEarAttempt, type EarAttempt, type EarChallengeItem, type EarExercise, type EarLevel, type EarMeter, type EarPhraseBars, type EarGrooveStyle } from "@/lib/ear-training";
import { loadEarSourceAudio } from "@/lib/ear-source-audio";
import type { Instrument, PatternHit, PracticePattern } from "@/lib/types";
import { useLocalization } from "@/components/LocalizationProvider";
import { TrainerNotationView } from "@/components/TrainerNotationView";
import type { EarLabPlaybackSegment } from "@/components/EarTrainingLabs";
import styles from "./EarTrainingAdditions.module.css";

const DRUM_VOICES: Array<{ id: Instrument; key: string }> = [
  { id: "kick", key: "Space" }, { id: "snare", key: "F" }, { id: "hihat", key: "J" }, { id: "tom", key: "T" }, { id: "crash", key: "Y" },
];
const EDITOR_SUBDIVISIONS = [4, 8, 12, 16, 20] as const;
const MEMORY_MAX_BARS = 8 as const;

function beatsPerBar(meter: EarMeter) {
  const [numerator, denominator] = meter.split("/").map(Number);
  return numerator! * 4 / denominator!;
}
function remapHitsAcrossGrid(hits: PatternHit[], oldMeter: EarMeter, oldSubdivision: number, nextMeter: EarMeter, nextBars: EarPhraseBars, nextSubdivision: number) {
  const oldStepsPerBar = beatsPerBar(oldMeter) * oldSubdivision / 4;
  const nextStepsPerBar = beatsPerBar(nextMeter) * nextSubdivision / 4;
  const totalNextSteps = Math.round(nextStepsPerBar * nextBars);
  const mapped = new Map<string, PatternHit>();
  for (const hit of hits) {
    const bar = Math.floor(hit.step / oldStepsPerBar);
    if (bar >= nextBars) continue;
    const localStep = hit.step - bar * oldStepsPerBar;
    const nextLocalStep = Math.max(0, Math.min(nextStepsPerBar - 1, Math.round(localStep * nextStepsPerBar / oldStepsPerBar)));
    const nextStep = bar * nextStepsPerBar + nextLocalStep;
    if (nextStep < totalNextSteps) mapped.set(`${hit.instrument}:${nextStep}`, { ...hit, step: nextStep });
  }
  return [...mapped.values()].sort((left, right) => left.step - right.step || left.instrument.localeCompare(right.instrument));
}

function challengeLevel(pattern: PracticePattern): EarLevel {
  const voices = new Set(pattern.hits.map(hit => hit.instrument));
  if (voices.size > 1) return "groove";
  if (pattern.subdivision === 12 || pattern.subdivision === 20) return "triplet";
  return pattern.subdivision >= 16 ? "rhythm" : "pulse";
}
function patternDifficulty(pattern: PracticePattern): PracticePattern["level"] {
  const level = challengeLevel(pattern);
  return level === "pulse" ? "Beginner" : level === "groove" ? "Advanced" : "Intermediate";
}

export function EarRhythmComposer({ disabled, savedItems = [], onSave, onPreview, onPractice }: {
  disabled?: boolean;
  savedItems?: Array<{ key: string; label: string; item: EarChallengeItem }>;
  onSave: (item: EarChallengeItem) => boolean | void;
  onPreview: (segment: EarLabPlaybackSegment) => void | Promise<void>;
  onPractice: (item: EarChallengeItem) => void;
}) {
  const { t } = useLocalization();
  const [name, setName] = useState("My notation study");
  const [meter, setMeter] = useState<EarMeter>("4/4");
  const [bars, setBars] = useState<EarPhraseBars>(1);
  const [subdivision, setSubdivision] = useState<number>(16);
  const [voice, setVoice] = useState<Instrument>("snare");
  const [style, setStyle] = useState<EarGrooveStyle>("free");
  const [bpm, setBpm] = useState(84);
  const [hits, setHits] = useState<PatternHit[]>([]);
  const [tradition, setTradition] = useState("");
  const [traditionNote, setTraditionNote] = useState("");
  const [traditionSource, setTraditionSource] = useState("");
  const [sourceId, setSourceId] = useState("");
  const [message, setMessage] = useState("");
  const beats = beatsPerBar(meter) * bars;
  const validSubdivisions = useMemo(() => EDITOR_SUBDIVISIONS.filter(value => Number.isInteger(beatsPerBar(meter) * value / 4)), [meter]);
  const activeSubdivision = validSubdivisions.includes(subdivision as typeof EDITOR_SUBDIVISIONS[number]) ? subdivision : validSubdivisions[0] ?? 4;
  const remapHitsForGrid = (nextMeter: EarMeter, nextBars: EarPhraseBars, nextSubdivision: number) => {
    setHits(remapHitsAcrossGrid(hits, meter, activeSubdivision, nextMeter, nextBars, nextSubdivision));
  };
  const updateGridForMeter = (nextMeter: EarMeter) => {
    const nextSubdivision = EDITOR_SUBDIVISIONS.includes(subdivision as typeof EDITOR_SUBDIVISIONS[number]) && Number.isInteger(beatsPerBar(nextMeter) * subdivision / 4) ? subdivision : EDITOR_SUBDIVISIONS.find(value => Number.isInteger(beatsPerBar(nextMeter) * value / 4)) ?? 4;
    remapHitsForGrid(nextMeter, bars, nextSubdivision);
    setMeter(nextMeter);
    if (nextSubdivision !== subdivision) setSubdivision(nextSubdivision);
  };
  const updateGridForBars = (nextBars: EarPhraseBars) => {
    const nextSubdivision = validSubdivisions.includes(subdivision as typeof EDITOR_SUBDIVISIONS[number]) ? subdivision : validSubdivisions[0] ?? 4;
    remapHitsForGrid(meter, nextBars, nextSubdivision);
    setBars(nextBars);
    if (nextSubdivision !== subdivision) setSubdivision(nextSubdivision);
  };
  const updateGridForSubdivision = (nextSubdivision: number) => {
    remapHitsForGrid(meter, bars, nextSubdivision);
    setSubdivision(nextSubdivision);
  };

  const pattern = useMemo<PracticePattern>(() => ({
    id: "ear-composer-draft",
    name: name.trim().slice(0, 80) || t("Untitled rhythm"),
    level: patternDifficulty({ id: "draft", name, level: "Intermediate", description: "", beats, subdivision: activeSubdivision, defaultBpm: bpm, tempoRange: [40, 200], hits }),
    description: traditionNote.trim().slice(0, 400) || t("A rhythm written directly on the drum staff."),
    beats,
    subdivision: activeSubdivision,
    defaultBpm: bpm,
    tempoRange: [40, 200],
    hits,
  }), [name, t, beats, activeSubdivision, bpm, hits, traditionNote]);
  const stepCount = Math.round(pattern.beats * pattern.subdivision / 4);
  const grouping = earMeterGroupings(meter)[0];
  const item = useMemo<EarChallengeItem>(() => ({
    id: "ear-composer-draft",
    level: challengeLevel(pattern),
    meter,
    feel: "straight",
    ...(grouping ? { grouping } : {}),
    bars,
    style,
    complexity: new Set(pattern.hits.map(hit => hit.instrument)).size > 1 ? 2 : 1,
    pattern,
    ...(tradition.trim() ? { tradition: tradition.trim().slice(0, 100) } : {}),
    ...(traditionNote.trim() ? { traditionNote: traditionNote.trim().slice(0, 400) } : {}),
    ...(traditionSource.trim() ? { traditionSource: traditionSource.trim().slice(0, 320) } : {}),
  }), [pattern, meter, grouping, bars, style, tradition, traditionNote, traditionSource]);

  const toggle = (step: number) => setHits(current => current.some(hit => hit.step === step && hit.instrument === voice)
    ? current.filter(hit => hit.step !== step || hit.instrument !== voice)
    : [...current, { step, instrument: voice }].sort((left, right) => left.step - right.step || left.instrument.localeCompare(right.instrument)));

  const loadSource = (key: string) => {
    setSourceId(key);
    const source = savedItems.find(entry => entry.key === key)?.item;
    if (!source) { setName("My notation study"); setMeter("4/4"); setBars(1); setSubdivision(16); setStyle("free"); setBpm(84); setHits([]); setTradition(""); setTraditionNote(""); setTraditionSource(""); setMessage(""); return; }
    const sourceSubdivision = EDITOR_SUBDIVISIONS.includes(source.pattern.subdivision as typeof EDITOR_SUBDIVISIONS[number]) && Number.isInteger(beatsPerBar(source.meter) * source.pattern.subdivision / 4)
      ? source.pattern.subdivision
      : EDITOR_SUBDIVISIONS.find(value => Number.isInteger(beatsPerBar(source.meter) * value / 4)) ?? 4;
    setName(source.pattern.name); setMeter(source.meter); setBars(source.bars); setSubdivision(sourceSubdivision);
    setStyle(source.style); setBpm(source.pattern.defaultBpm); setHits(remapHitsAcrossGrid(source.pattern.hits, source.meter, source.pattern.subdivision, source.meter, source.bars, sourceSubdivision));
    setTradition(source.tradition ?? ""); setTraditionNote(source.traditionNote ?? ""); setTraditionSource(source.traditionSource ?? "");
    setMessage(t("Notation copied into the editor. Saving adds a new pack item; its recording link is not copied because the edited notes may no longer match it."));
  };

  const save = () => {
    if (!hits.length) { setMessage(t("Add at least one note to the score first.")); return; }
    if (traditionSource.trim() && !/^https?:\/\//i.test(traditionSource.trim())) { setMessage(t("Enter a complete http or https source link, or leave the field empty.")); return; }
    const saved = onSave({ ...item, id: crypto.randomUUID(), pattern: { ...pattern, id: `ear-authored-${crypto.randomUUID()}` } });
    setMessage(saved === false ? t("The rhythm could not be added to the selected pack.") : t("Notation saved to your rhythm pack."));
  };

  return <section className={`card ${styles.panel}`} aria-labelledby="ear-rhythm-composer-heading">
    <span className="eyebrow">{t("Write on the score")}</span>
    <h3 id="ear-rhythm-composer-heading">{t("Notation-first rhythm editor")}</h3>
    <p>{t("Create a rhythm by editing notes on the drum staff. Longer phrases can be saved in packs, practiced, synced, and shared as notation.")}</p>
    <div className={styles.controls}>
      {savedItems.length ? <label>{t("Start from a saved phrase")}<select value={sourceId} disabled={disabled} onChange={event => loadSource(event.target.value)}><option value="">{t("New rhythm")}</option>{savedItems.map(entry => <option key={entry.key} value={entry.key}>{entry.label}</option>)}</select></label> : null}
      <label>{t("Rhythm name")}<input type="text" maxLength={80} value={name} disabled={disabled} onChange={event => setName(event.target.value)} /></label>
      <label>{t("Meter")}<select value={meter} disabled={disabled} onChange={event => updateGridForMeter(event.target.value as EarMeter)}>{EAR_METERS.map(value => <option key={value} value={value}>{t(value)}</option>)}</select></label>
      <label>{t("Phrase length")}<select value={bars} disabled={disabled} onChange={event => updateGridForBars(Number(event.target.value) as EarPhraseBars)}>{Array.from({ length: 8 }, (_, index) => index + 1).map(value => <option key={value} value={value}>{value} {t(value === 1 ? "bar" : "bars")}</option>)}</select></label>
      <label>{t("Smallest note value")}<select value={activeSubdivision} disabled={disabled} onChange={event => updateGridForSubdivision(Number(event.target.value))}>{validSubdivisions.map(value => <option key={value} value={value}>{t(value === 4 ? "Quarter notes" : value === 8 ? "Eighth notes" : value === 12 ? "Triplets" : value === 16 ? "Sixteenth notes" : value === 20 ? "Quintuplets" : "{count} subdivisions per quarter", { count: value })}</option>)}</select></label>
      <label>{t("Drum voice to edit")}<select value={voice} disabled={disabled} onChange={event => setVoice(event.target.value as Instrument)}>{DRUM_VOICES.map(value => <option key={value.id} value={value.id}>{t(value.id)}</option>)}</select></label>
      <label>{t("Groove family")}<select value={style} disabled={disabled} onChange={event => setStyle(event.target.value as EarGrooveStyle)}>{EAR_GROOVE_STYLES.map(value => <option key={value} value={value}>{t(value === "free" ? "Open groove" : value)}</option>)}</select></label>
      <label>{t("Tempo")} · {bpm} BPM<input type="range" min={40} max={200} step={1} value={bpm} disabled={disabled} onChange={event => setBpm(Number(event.target.value))} /></label>
    </div>
    <p className={styles.hint}>{t("Select a drum voice, then click or keyboard-focus a staff position to add or remove its note. The notation remains the source of truth for this phrase.")}</p>
    <TrainerNotationView pattern={pattern} meter={meter} grouping={grouping} showRhythmStems editor={{ instrument: voice, onToggle: toggle, isActive: step => hits.some(hit => hit.instrument === voice && hit.step === step), isEnabled: step => step < stepCount, label: step => t("Toggle {voice} on bar {bar}, beat position {position}", { voice: t(voice), bar: Math.floor(step / Math.max(1, stepCount / bars)) + 1, position: step + 1 }) }} />
    <details className={styles.context}>
      <summary>{t("Style and source context · optional")}</summary>
      <p>{t("For culturally specific or recorded material, include a source and a short context note. This helps learners distinguish your notes from verified claims about a tradition.")}</p>
      <div className={styles.controls}>
        <label>{t("Tradition or regional style")}<input maxLength={100} value={tradition} disabled={disabled} onChange={event => setTradition(event.target.value)} placeholder={t("Use the name from your source or teacher")} /></label>
        <label>{t("Context or counting note")}<input maxLength={400} value={traditionNote} disabled={disabled} onChange={event => setTraditionNote(event.target.value)} placeholder={t("What should the learner listen for?")} /></label>
        <label>{t("Reference source link")}<input type="url" maxLength={320} value={traditionSource} disabled={disabled} onChange={event => setTraditionSource(event.target.value)} placeholder="https://" /></label>
      </div>
    </details>
    <div className={styles.actions}>
      <button type="button" className="button-secondary" disabled={disabled || !hits.length} onClick={() => void onPreview({ pattern, meter, feel: "straight", bpm })}>{t("Listen to this notation")}</button>
      <button type="button" className="button-secondary" disabled={disabled || !hits.length} onClick={() => onPractice(item)}>{t("Practice this notation")}</button>
      <button type="button" disabled={disabled || !hits.length} onClick={save}>{t("Add notation to pack")}</button>
    </div>
    {message ? <p role="status" aria-live="polite">{message}</p> : null}
  </section>;
}

export function EarPerformanceLibrary({ disabled, items, onPractice }: { disabled?: boolean; items: EarChallengeItem[]; onPractice: (item: EarChallengeItem) => void }) {
  const { t } = useLocalization();
  const recordings = useMemo(() => items.filter(item => item.sourceAudio), [items]);
  const [meterFilter, setMeterFilter] = useState("all");
  const [styleFilter, setStyleFilter] = useState("all");
  const [traditionFilter, setTraditionFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [loadedAudio, setLoadedAudio] = useState<{ id: string; url: string } | null>(null);
  const [missingAudioId, setMissingAudioId] = useState<string | null>(null);
  const visible = recordings.filter(item => (meterFilter === "all" || item.meter === meterFilter)
    && (styleFilter === "all" || item.style === styleFilter)
    && (traditionFilter === "all" || item.tradition === traditionFilter)
    && (!search.trim() || `${item.pattern.name} ${item.sourceAudio?.name ?? ""} ${item.sourceAudio?.credit ?? ""} ${item.tradition ?? ""}`.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())));
  const selected = visible.find(item => item.sourceAudio?.id === selectedId) ?? visible[0];
  const traditions = [...new Set(recordings.flatMap(item => item.tradition ? [item.tradition] : []))].sort((left, right) => left.localeCompare(right));
  const selectedAudioId = selected?.sourceAudio?.id;

  useEffect(() => {
    if (!selectedAudioId) return;
    let active = true;
    let url: string | null = null;
    void loadEarSourceAudio(selectedAudioId).then(blob => {
      if (!active) return;
      if (!blob) { setMissingAudioId(selectedAudioId); return; }
      url = URL.createObjectURL(blob); setLoadedAudio({ id: selectedAudioId, url }); setMissingAudioId(null);
    }).catch(() => { if (active) setMissingAudioId(selectedAudioId); });
    return () => { active = false; if (url) URL.revokeObjectURL(url); };
  }, [selectedAudioId]);
  const audioUrl = loadedAudio && selected?.sourceAudio?.id === loadedAudio.id ? loadedAudio.url : null;
  const audioStatus = !selected?.sourceAudio ? "idle" : audioUrl ? "ready" : missingAudioId === selected.sourceAudio.id ? "missing" : "loading";

  return <section className={styles.panel} aria-labelledby="ear-performance-library-heading">
    <span className="eyebrow">{t("Your rights-cleared recordings")}</span>
    <h3 id="ear-performance-library-heading">{t("Recorded performance library")}</h3>
    <p>{t("Browse the performance clips you imported, with their notation, performer credit, style context, and permission notes. Original audio remains on this device.")}</p>
    {!recordings.length ? <p>{t("Import a clip with performer credit and permission details to start this library.")}</p> : <>
      <div className={styles.controls}>
        <label>{t("Search performances")}<input type="search" value={search} disabled={disabled} onChange={event => setSearch(event.target.value)} /></label>
        <label>{t("Meter")}<select value={meterFilter} disabled={disabled} onChange={event => setMeterFilter(event.target.value)}><option value="all">{t("All meters")}</option>{[...new Set(recordings.map(item => item.meter))].map(value => <option key={value} value={value}>{t(value)}</option>)}</select></label>
        <label>{t("Groove family")}<select value={styleFilter} disabled={disabled} onChange={event => setStyleFilter(event.target.value)}><option value="all">{t("All styles")}</option>{[...new Set(recordings.map(item => item.style))].map(value => <option key={value} value={value}>{t(value)}</option>)}</select></label>
        {traditions.length ? <label>{t("Tradition or region")}<select value={traditionFilter} disabled={disabled} onChange={event => setTraditionFilter(event.target.value)}><option value="all">{t("All traditions")}</option>{traditions.map(value => <option key={value} value={value}>{value}</option>)}</select></label> : null}
      </div>
      {visible.length ? <div className={styles.libraryGrid}>
        <ul className={styles.list}>{visible.map(item => <li key={item.sourceAudio!.id}><button type="button" className={item.sourceAudio!.id === selected?.sourceAudio?.id ? styles.selected : ""} aria-pressed={item.sourceAudio!.id === selected?.sourceAudio?.id} onClick={() => setSelectedId(item.sourceAudio!.id)}><strong>{item.pattern.name}</strong><small>{item.sourceAudio!.name}</small><small>{item.tradition || t(item.style)} · {t(item.meter)}</small></button></li>)}</ul>
        {selected?.sourceAudio ? <div className={styles.performanceCard}>
          <h4>{selected.pattern.name}</h4>
          <p>{selected.tradition || t(selected.style)} · {t(selected.meter)} · {selected.pattern.defaultBpm} BPM · {selected.bars} {t(selected.bars === 1 ? "bar" : "bars")}</p>
          <TrainerNotationView pattern={selected.pattern} meter={selected.meter} grouping={selected.grouping} showRhythmStems />
          <p><strong>{t("Recording")}</strong>: {selected.sourceAudio.name}</p>
          {selected.sourceAudio.credit ? <p><strong>{t("Performer or credit")}</strong>: {selected.sourceAudio.credit}</p> : null}
          {selected.sourceAudio.rights ? <p><strong>{t("Permission")}</strong>: {selected.sourceAudio.rights}{selected.sourceAudio.rightsUrl ? <> · <a href={selected.sourceAudio.rightsUrl} target="_blank" rel="noreferrer">{t("View source")}</a></> : null}</p> : null}
          {selected.traditionNote ? <p><strong>{t("Listening context")}</strong>: {selected.traditionNote}{selected.traditionSource ? <> · <a href={selected.traditionSource} target="_blank" rel="noreferrer">{t("Reference")}</a></> : null}</p> : null}
          {audioUrl ? <audio controls preload="metadata" src={audioUrl} /> : <p role="status">{t(audioStatus === "loading" ? "Loading the local recording…" : "This recording is stored on the device where it was imported.")}</p>}
          <button type="button" disabled={disabled} onClick={() => onPractice(selected)}>{t("Practice from notation")}</button>
        </div> : null}
      </div> : <p>{t("No recordings match those filters.")}</p>}
    </>}
  </section>;
}

type MemoryPhase = "idle" | "loading" | "listening" | "answer-ready" | "answering" | "results";

export function EarMemorySpanTrainer({ disabled, bpm, bestBarCount = 0, onPreview, onScore }: {
  disabled?: boolean;
  bpm: number;
  bestBarCount?: number;
  onPreview: (segment: EarLabPlaybackSegment) => void | Promise<void>;
  onScore: (exercise: EarExercise, result: ReturnType<typeof scoreEarAttempt>) => void;
}) {
  const { t } = useLocalization();
  const [bars, setBars] = useState<EarPhraseBars>(1);
  const [meter, setMeter] = useState<EarMeter>("4/4");
  const [complexity, setComplexity] = useState<1 | 2 | 3>(1);
  const [phase, setPhase] = useState<MemoryPhase>("idle");
  const [exercise, setExercise] = useState<EarExercise | null>(null);
  const [lastResult, setLastResult] = useState<ReturnType<typeof scoreEarAttempt> | null>(null);
  const [hitCount, setHitCount] = useState(0);
  const [longest, setLongest] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startedAt = useRef(0);
  const capture = useRef<EarAttempt[]>([]);
  const player = useRef<DrumAudio | null>(null);

  const clearTimer = useCallback(() => { if (timer.current) clearTimeout(timer.current); timer.current = null; }, []);
  const closePlayer = useCallback(() => { player.current?.close(); player.current = null; }, []);
  useEffect(() => () => { clearTimer(); closePlayer(); }, [clearTimer, closePlayer]);

  const durationMs = exercise ? exercise.pattern.beats * 60_000 / bpm : 0;
  const bestSpan = Math.max(longest, bestBarCount);
  const startListening = async () => {
    if (disabled) return;
    clearTimer(); closePlayer(); capture.current = []; setHitCount(0); setLastResult(null); setPhase("loading");
    const seed = crypto.getRandomValues(new Uint32Array(1))[0]!;
    const base = createEarExercise(bars === 1 ? "pulse" : bars < 4 ? "rhythm" : "groove", seed, undefined, { meter, bars, style: "free", complexity, includeChoices: false });
    const next: EarExercise = { ...base, bars, meter, feel: "straight", style: "free", complexity };
    setExercise(next);
    const nextDurationMs = next.pattern.beats * 60_000 / bpm;
    const nextCountInMs = beatsPerBar(next.meter) * 60_000 / bpm;
    setPhase("listening");
    try { await onPreview({ pattern: next.pattern, meter: next.meter, feel: "straight", bpm }); }
    catch { setPhase("idle"); return; }
    timer.current = setTimeout(() => setPhase("answer-ready"), nextCountInMs + nextDurationMs + 280);
  };

  const finishAnswer = useCallback(() => {
    if (!exercise) return;
    clearTimer();
    const scored = scoreEarAttempt(exercise.pattern, bpm, capture.current, exercise.feel);
    setLastResult(scored); setPhase("results");
    if (scored.summary.score >= 80) setLongest(current => Math.max(current, bars));
    onScore(exercise, scored);
  }, [exercise, clearTimer, bpm, bars, onScore]);

  const startAnswer = () => {
    if (!exercise || disabled) return;
    capture.current = []; setHitCount(0); startedAt.current = performance.now();
    player.current?.close(); player.current = createDrumAudio();
    void player.current?.ready.catch(() => undefined);
    setPhase("answering");
    timer.current = setTimeout(finishAnswer, durationMs + 200);
  };

  const recordHit = useCallback((instrument: Instrument) => {
    if (phase !== "answering" || disabled) return;
    const atMs = performance.now() - startedAt.current;
    if (atMs < 0 || atMs > durationMs) return;
    capture.current.push({ instrument, atMs }); setHitCount(capture.current.length);
    player.current?.hit(instrument);
  }, [phase, disabled, durationMs]);

  useEffect(() => {
    if (phase !== "answering") return;
    const keyVoice: Record<string, Instrument> = { Space: "kick", KeyF: "snare", KeyJ: "hihat", KeyT: "tom", KeyY: "crash" };
    const handle = (event: KeyboardEvent) => {
      if (event.repeat || event.target instanceof HTMLElement && (event.target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT", "BUTTON"].includes(event.target.tagName))) return;
      const instrument = keyVoice[event.code];
      if (!instrument) return;
      event.preventDefault(); recordHit(instrument);
    };
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  }, [phase, recordHit]);

  const nextSpan = () => {
    setBars(current => current < MEMORY_MAX_BARS ? (current + 1) as EarPhraseBars : current);
    setComplexity(current => current < 3 ? (current + 1) as 1 | 2 | 3 : current);
    setPhase("idle"); setExercise(null); setLastResult(null);
  };
  const retrySpan = () => { setPhase("idle"); setExercise(null); setLastResult(null); };
  const busy = phase === "loading" || phase === "listening" || phase === "answering";

  return <section className={styles.panel} aria-labelledby="ear-memory-span-heading">
    <span className="eyebrow">{t("Rhythm memory")}</span>
    <h3 id="ear-memory-span-heading">{t("Progressive memory span")}</h3>
    <p>{t("Listen once, then reproduce the phrase without a visible score. A score appears after you finish. Reach 80% to add another bar.")}</p>
    <div className={styles.controls}>
      <label>{t("Meter")}<select value={meter} disabled={busy || disabled} onChange={event => setMeter(event.target.value as EarMeter)}>{EAR_METERS.map(value => <option key={value} value={value}>{t(value)}</option>)}</select></label>
      <label>{t("Current span")}<span className={styles.value}>{bars} {t(bars === 1 ? "bar" : "bars")}</span></label>
      <label>{t("Longest recalled")}<span className={styles.value}>{bestSpan || "—"} {bestSpan ? t(bestSpan === 1 ? "bar" : "bars") : ""}</span></label>
    </div>
    <p className={styles.hint}>{t("The drum notation stays hidden during listening and recall; it appears here for review after your answer.")}</p>
    <div className={styles.actions}>
      {phase === "idle" || phase === "results" ? <button type="button" disabled={disabled} onClick={() => void startListening()}>{t(phase === "results" ? "Start another phrase" : "Listen once")}</button> : null}
      {phase === "loading" ? <p role="status">{t("Preparing the phrase…")}</p> : null}
      {phase === "listening" ? <p role="status">{t("Listen and remember the phrase. The notation will be shown after your recall.")}</p> : null}
      {phase === "answer-ready" ? <button type="button" disabled={disabled} onClick={startAnswer}>{t("Start your recall")}</button> : null}
      {phase === "answering" ? <><p role="status" aria-live="polite">{t("Play the phrase now. Hits received")}: {hitCount}</p>{DRUM_VOICES.map(item => <button type="button" key={item.id} disabled={disabled} className="button-secondary" onClick={() => recordHit(item.id)}>{t(item.id)} · {item.key === "Space" ? t("Space") : item.key}</button>)}</> : null}
      {phase === "results" && exercise && lastResult ? <div className={styles.result}>
        <strong>{t("Recall score")}: {lastResult.summary.score}%</strong>
        <p>{lastResult.summary.great} {t("great")} · {lastResult.summary.good} {t("good")} · {lastResult.summary.miss} {t("missed")} · {lastResult.summary.extra} {t("extra")}</p>
        <TrainerNotationView pattern={exercise.pattern} meter={exercise.meter} grouping={exercise.grouping} feedback={lastResult.rated.flatMap(hit => hit.step === undefined ? [] : [{ instrument: hit.instrument as Instrument, step: hit.step, review: hit.rating === "miss" ? "missed" as const : hit.rating === "extra" ? "violation" as const : hit.rating === "great" ? "matched" as const : (hit.offsetMs ?? 0) < 0 ? "early" as const : "late" as const }])} showRhythmStems />
        <div className={styles.actions}>
          {lastResult.summary.score >= 80 && bars < MEMORY_MAX_BARS ? <button type="button" onClick={nextSpan}>{t("Try a longer span")}</button> : null}
          <button type="button" className="button-secondary" onClick={retrySpan}>{t("Retry this span")}</button>
        </div>
      </div> : null}
    </div>
  </section>;
}
