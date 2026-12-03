"use client";

import { useMemo, useState } from "react";
import { EAR_GROOVE_LESSONS, type EarConfusion, type EarFeel, type EarMeter, type EarMode, type EarSkill } from "@/lib/ear-training";
import type { PatternHit, PracticePattern } from "@/lib/types";
import { TrainerNotationView } from "@/components/TrainerNotationView";
import { useLocalization } from "@/components/LocalizationProvider";
import styles from "./EarTrainingLabs.module.css";

export type EarLabPlaybackSegment = { pattern: PracticePattern; meter: EarMeter; feel: EarFeel; bpm: number };
export type EarLabScoreSubmission = { mode: Extract<EarMode, "metric-modulation" | "transformation">; score: number; pattern: PracticePattern; meter: EarMeter; feel: EarFeel; bpm: number; skill: EarSkill; assisted: boolean; confusion?: EarConfusion };
type Props = {
  onPreview: (segments: EarLabPlaybackSegment[], scheduledStartAt?: number) => void;
  onUseGroove: (lesson: (typeof EAR_GROOVE_LESSONS)[number], bpm: number) => void;
  onScore: (submission: EarLabScoreSubmission) => void;
};

const TRANSFORMS = [
  { id: "shift", label: "A hit moved one subdivision" },
  { id: "add", label: "A hit was added" },
  { id: "remove", label: "A hit was removed" },
  { id: "same", label: "The phrase stayed the same" },
] as const;
type TransformId = (typeof TRANSFORMS)[number]["id"];
type TransformRound = { lesson: (typeof EAR_GROOVE_LESSONS)[number]; changed: PracticePattern; transform: TransformId };
type MetricRatio = { from: 2 | 3 | 4; to: 2 | 3 | 4 };
type MetricRound = { ratio: MetricRatio; source: PracticePattern; target: PracticePattern; sourceMeter: EarMeter; targetMeter: EarMeter; sourceBpm: number; targetBpm: number };
const METRIC_RATIOS: MetricRatio[] = [{ from: 2, to: 3 }, { from: 3, to: 2 }, { from: 3, to: 4 }, { from: 4, to: 3 }];

function meterForPulses(pulses: number): EarMeter { return `${pulses}/4` as EarMeter; }
function metricPattern(pulses: number, bpm: number, id: string, name: string): PracticePattern {
  const hits: PatternHit[] = [];
  for (let step = 0; step < pulses * 2; step += 1) hits.push({ step, instrument: "hihat" });
  hits.push({ step: 0, instrument: "kick", accent: true, velocityTarget: 112 });
  if (pulses > 1) hits.push({ step: Math.floor(pulses / 2) * 2, instrument: "snare", accent: true, velocityTarget: 96 });
  return { id, name, level: "Intermediate", description: "A pulse-reinterpretation study.", beats: pulses, subdivision: 8, defaultBpm: bpm, tempoRange: [40, 180], hits: hits.sort((a, b) => a.step - b.step || a.instrument.localeCompare(b.instrument)) };
}
function createMetricRound(seed: number): MetricRound {
  const ratio = METRIC_RATIOS[Math.abs(seed) % METRIC_RATIOS.length]!;
  const sourceBpm = 72 + Math.abs(seed * 17) % 25;
  const targetBpm = Math.round(sourceBpm * ratio.to / ratio.from);
  return {
    ratio,
    source: metricPattern(ratio.from, sourceBpm, `metric-source-${seed}`, "Before the pulse shift"),
    target: metricPattern(ratio.to, targetBpm, `metric-target-${seed}`, "After the pulse shift"),
    sourceMeter: meterForPulses(ratio.from), targetMeter: meterForPulses(ratio.to), sourceBpm, targetBpm,
  };
}
function ratioLabel(ratio: MetricRatio) { return `${ratio.from} → ${ratio.to}`; }
function transformLabel(id: TransformId) { return TRANSFORMS.find(item => item.id === id)!.label; }
function createTransformRound(seed: number): TransformRound {
  const lesson = EAR_GROOVE_LESSONS[Math.abs(seed * 13 + 5) % EAR_GROOVE_LESSONS.length]!;
  const source = lesson.pattern;
  const totalSteps = Math.max(1, Math.round(source.beats * source.subdivision / 4));
  const hits = source.hits.map(hit => ({ ...hit }));
  const shiftChoices = hits.flatMap((hit, index) => [1, -1].map(delta => ({ hit, index, step: hit.step + delta })))
      .filter(candidate => candidate.step >= 0 && candidate.step < totalSteps && !hits.some((hit, index) => index !== candidate.index && hit.instrument === candidate.hit.instrument && hit.step === candidate.step));
  const instruments = ["kick", "snare", "hihat"] as const;
  const addChoices = instruments.flatMap(instrument => Array.from({ length: totalSteps }, (_, step) => ({ instrument, step })))
    .filter(candidate => !hits.some(hit => hit.instrument === candidate.instrument && hit.step === candidate.step));
  const removeChoices = hits.map((hit, index) => ({ hit, index })).filter(({ hit }) => hits.filter(other => other.instrument === hit.instrument).length > 1);
  const desired = TRANSFORMS[Math.abs(seed * 7 + 3) % TRANSFORMS.length]!.id;
  const choicesAvailable: Record<TransformId, boolean> = { shift: shiftChoices.length > 0, add: addChoices.length > 0, remove: removeChoices.length > 0, same: true };
  const operation = choicesAvailable[desired] ? desired : TRANSFORMS.find(item => choicesAvailable[item.id])!.id;
  if (operation === "shift") {
    const choice = shiftChoices[Math.abs(seed * 19 + 11) % shiftChoices.length];
    if (choice) hits[choice.index] = { ...choice.hit, step: choice.step };
  } else if (operation === "add") {
    const choice = addChoices[Math.abs(seed * 23 + 7) % addChoices.length];
    if (choice) hits.push(choice);
  } else if (operation === "remove") {
    const choice = removeChoices[Math.abs(seed * 29 + 13) % removeChoices.length];
    if (choice) hits.splice(choice.index, 1);
  }
  const changed: PracticePattern = { ...source, id: `ear-transform-${seed}`, name: "Second phrase", hits: hits.sort((a, b) => a.step - b.step || a.instrument.localeCompare(b.instrument)) };
  return { lesson, changed, transform: operation };
}

export function EarTrainingLabs({ onPreview, onUseGroove, onScore }: Props) {
  const { t } = useLocalization();
  const [styleFilter, setStyleFilter] = useState("all");
  const [meterFilter, setMeterFilter] = useState("all");
  const [selectedGrooveId, setSelectedGrooveId] = useState(EAR_GROOVE_LESSONS[0]!.id);
  const [catalogBpm, setCatalogBpm] = useState(84);
  const [metricRound, setMetricRound] = useState(() => createMetricRound(31));
  const [metricListens, setMetricListens] = useState(0);
  const [metricAnswer, setMetricAnswer] = useState<number | null>(null);
  const [transformRound, setTransformRound] = useState(() => createTransformRound(17));
  const [transformListens, setTransformListens] = useState(0);
  const [transformAnswer, setTransformAnswer] = useState<TransformId | null>(null);
  const grooves = useMemo(() => EAR_GROOVE_LESSONS.filter(lesson => (styleFilter === "all" || lesson.style === styleFilter) && (meterFilter === "all" || lesson.meter === meterFilter)), [styleFilter, meterFilter]);
  const selectedGroove = grooves.find(lesson => lesson.id === selectedGrooveId) ?? grooves[0];
  const metricCorrectIndex = METRIC_RATIOS.findIndex(ratio => ratio.from === metricRound.ratio.from && ratio.to === metricRound.ratio.to);

  const previewMetric = () => {
    onPreview([
      { pattern: metricRound.source, meter: metricRound.sourceMeter, feel: "straight", bpm: metricRound.sourceBpm },
      { pattern: metricRound.target, meter: metricRound.targetMeter, feel: "straight", bpm: metricRound.targetBpm },
    ]);
    setMetricListens(count => count + 1);
  };
  const answerMetric = (index: number) => {
    if (metricAnswer !== null || !metricListens) return;
    setMetricAnswer(index);
    const correct = index === metricCorrectIndex;
    const expected = ratioLabel(metricRound.ratio);
    onScore({ mode: "metric-modulation", score: correct ? 100 : 0, pattern: metricRound.source, meter: metricRound.sourceMeter, feel: "straight", bpm: metricRound.sourceBpm, skill: "tempo-control", assisted: metricListens > 1,
      ...(!correct ? { confusion: { skill: "tempo-control", expected, chosen: ratioLabel(METRIC_RATIOS[index]!) } } : {}) });
  };
  const nextMetric = () => { setMetricRound(createMetricRound(Math.floor(Math.random() * 1_000_000))); setMetricListens(0); setMetricAnswer(null); };

  const previewTransform = () => {
    const lesson = transformRound.lesson;
    const bpm = Math.max(40, Math.min(180, lesson.pattern.defaultBpm));
    onPreview([
      { pattern: lesson.pattern, meter: lesson.meter, feel: lesson.feel, bpm },
      { pattern: transformRound.changed, meter: lesson.meter, feel: lesson.feel, bpm },
    ]);
    setTransformListens(count => count + 1);
  };
  const answerTransform = (choice: TransformId) => {
    if (transformAnswer !== null || !transformListens) return;
    setTransformAnswer(choice);
    const correct = choice === transformRound.transform;
    onScore({ mode: "transformation", score: correct ? 100 : 0, pattern: transformRound.lesson.pattern, meter: transformRound.lesson.meter, feel: transformRound.lesson.feel, bpm: transformRound.lesson.pattern.defaultBpm, skill: "error-detection", assisted: transformListens > 1,
      ...(!correct ? { confusion: { skill: "error-detection", expected: transformLabel(transformRound.transform), chosen: transformLabel(choice) } } : {}) });
  };
  const nextTransform = () => { setTransformRound(createTransformRound(Math.floor(Math.random() * 1_000_000))); setTransformListens(0); setTransformAnswer(null); };

  return <section className={styles.root} aria-label={t("Rhythm reference library and advanced listening labs")}>
    <section className={styles.panel} aria-labelledby="ear-groove-library-heading">
      <div className={styles.heading}><div><span className="eyebrow">{t("Listen and explore")}</span><h3 id="ear-groove-library-heading">{t("Built-in groove library")}</h3><p>{t("Browse the notation, hear it on the app’s recorded acoustic drum samples, then load a groove into practice.")}</p></div></div>
      <div className={styles.filters}><label>{t("Style")}<select value={styleFilter} onChange={event => setStyleFilter(event.target.value)}><option value="all">{t("All styles")}</option>{[...new Set(EAR_GROOVE_LESSONS.map(lesson => lesson.style))].map(style => <option key={style} value={style}>{t(style)}</option>)}</select></label><label>{t("Meter")}<select value={meterFilter} onChange={event => setMeterFilter(event.target.value)}><option value="all">{t("All meters")}</option>{[...new Set(EAR_GROOVE_LESSONS.map(lesson => lesson.meter))].map(meter => <option key={meter} value={meter}>{t(meter)}</option>)}</select></label><label>{t("Tempo")} · {catalogBpm} BPM<input type="range" min={40} max={140} step={1} value={catalogBpm} onChange={event => setCatalogBpm(Number(event.target.value))} /></label></div>
      {selectedGroove ? <div className={styles.libraryGrid}><ul className={styles.grooveList}>{grooves.map(lesson => <li key={lesson.id}><button type="button" className={lesson.id === selectedGroove.id ? styles.selected : ""} aria-pressed={lesson.id === selectedGroove.id} onClick={() => { setSelectedGrooveId(lesson.id); setCatalogBpm(lesson.pattern.defaultBpm); }}>{t(lesson.name)}<small>{t(lesson.meter)} · {t(lesson.style)}</small></button></li>)}</ul><div className={styles.scoreCard}><h4>{t(selectedGroove.name)}</h4><p>{t(selectedGroove.concept)}</p><p className={styles.hint}>{t(selectedGroove.hint)}</p><TrainerNotationView pattern={selectedGroove.pattern} meter={selectedGroove.meter} showRhythmStems /><div className={styles.actions}><button type="button" className="button-secondary" onClick={() => onPreview([{ pattern: selectedGroove.pattern, meter: selectedGroove.meter, feel: selectedGroove.feel, bpm: catalogBpm }])}>{t("Listen")}</button><button type="button" onClick={() => onUseGroove(selectedGroove, catalogBpm)}>{t("Use this groove")}</button></div></div></div> : <p>{t("No built-in grooves match these filters.")}</p>}
      <details className={styles.license}><summary>{t("Sample source and license")}</summary><p>{t("The app’s kit uses acoustic drum recordings performed by Austin McMahon. The bundled hits are CC0 1.0; this library sequences those recorded hits into notation-led practice grooves and does not include complete band recordings.")}</p><a href="https://creativecommons.org/publicdomain/zero/1.0/" target="_blank" rel="noreferrer">{t("CC0 1.0 license details")}</a><span> · <a href="https://github.com/sfzinstruments/virtuosity_drums" target="_blank" rel="noreferrer">{t("Sample source")}</a></span></details>
    </section>

    <section className={styles.panel} aria-labelledby="metric-lab-heading">
      <div className={styles.heading}><div><span className="eyebrow">{t("Pulse reinterpretation")}</span><h3 id="metric-lab-heading">{t("Metric modulation lab")}</h3><p>{t("Hear two equal-length phrases with different pulse counts. Identify how many old pulses become new pulses; the score reveals both meters after your answer.")}</p></div></div>
      {metricAnswer === null ? <div className={styles.exercise}><p>{t("Listen for the pulse to change while the phrase keeps the same total length.")}</p><TrainerNotationView pattern={metricRound.source} meter={metricRound.sourceMeter} showRhythmStems /><button type="button" className="button-secondary" onClick={previewMetric}>{t(metricListens ? "Listen again · before then after" : "Listen · before then after")}</button><fieldset className={styles.choices}><legend>{t("How was the pulse reinterpreted?")}</legend>{METRIC_RATIOS.map((ratio, index) => <button type="button" key={ratioLabel(ratio)} disabled={!metricListens} onClick={() => answerMetric(index)}>{t("{from} pulses become {to}", { from: ratio.from, to: ratio.to })}</button>)}</fieldset></div> : <div className={styles.exercise}><p role="status">{metricAnswer === metricCorrectIndex ? t("Correct. The pulse relationship is {from} to {to}.", { from: metricRound.ratio.from, to: metricRound.ratio.to }) : t("The pulse relationship was {from} to {to}.", { from: metricRound.ratio.from, to: metricRound.ratio.to })} {t("The phrase tempo changed from {source} BPM to {target} BPM.", { source: metricRound.sourceBpm, target: metricRound.targetBpm })}</p><div className={styles.scorePair}><div><strong>{t("Before")} · {metricRound.sourceMeter} · {metricRound.sourceBpm} BPM</strong><TrainerNotationView pattern={metricRound.source} meter={metricRound.sourceMeter} showRhythmStems /></div><div><strong>{t("After")} · {metricRound.targetMeter} · {metricRound.targetBpm} BPM</strong><TrainerNotationView pattern={metricRound.target} meter={metricRound.targetMeter} showRhythmStems /></div></div><button type="button" onClick={nextMetric}>{t("Try another pulse shift")}</button></div>}
    </section>

    <section className={styles.panel} aria-labelledby="transform-lab-heading">
      <div className={styles.heading}><div><span className="eyebrow">{t("Rhythmic grammar")}</span><h3 id="transform-lab-heading">{t("Rhythm transformation lab")}</h3><p>{t("Compare two performances and name the change. The score marks both phrases after you answer.")}</p></div></div>
      {transformAnswer === null ? <div className={styles.exercise}><p>{t("Listen to phrase A, then phrase B. What changed?")}</p><strong>{t(transformRound.lesson.name)} · {t(transformRound.lesson.meter)}</strong><TrainerNotationView pattern={transformRound.lesson.pattern} meter={transformRound.lesson.meter} showRhythmStems /><button type="button" className="button-secondary" onClick={previewTransform}>{t(transformListens ? "Listen again · A then B" : "Listen · A then B")}</button><fieldset className={styles.choices}><legend>{t("Choose the transformation")}</legend>{TRANSFORMS.map(item => <button type="button" key={item.id} disabled={!transformListens} onClick={() => answerTransform(item.id)}>{t(item.label)}</button>)}</fieldset></div> : <div className={styles.exercise}><p role="status">{transformAnswer === transformRound.transform ? t("Correct: {change}.", { change: t(transformLabel(transformRound.transform)) }) : t("The change was: {change}.", { change: t(transformLabel(transformRound.transform)) })}</p><div className={styles.scorePair}><div><strong>{t("Phrase A · original")}</strong><TrainerNotationView pattern={transformRound.lesson.pattern} meter={transformRound.lesson.meter} showRhythmStems /></div><div><strong>{t("Phrase B · changed")}</strong><TrainerNotationView pattern={transformRound.changed} meter={transformRound.lesson.meter} showRhythmStems /></div></div><button type="button" onClick={nextTransform}>{t("Try another transformation")}</button></div>}
    </section>
  </section>;
}
