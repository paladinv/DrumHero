"use client";

import { useState } from "react";
import { improvisationPhraseSettings, meterParts, phraseDuration, playerPhraseStart, type ImprovisationTake } from "@/lib/improvisation";
import type { Instrument } from "@/lib/types";
import { useLocalization } from "./LocalizationProvider";
import styles from "./ImprovisationStudio.module.css";

const VOICES: Instrument[] = ["kick", "snare", "hihat", "tom", "crash"];

export function ImprovisationPhraseShape({ take, phrase }: { take: ImprovisationTake; phrase: number }) {
  const { t } = useLocalization();
  const [selectedPhrase, setSelectedPhrase] = useState(phrase);
  const phraseIndex = Math.max(0, Math.min(selectedPhrase, take.phrases - 1));
  const settings = improvisationPhraseSettings(take.settings, phraseIndex);
  const start = playerPhraseStart(take.settings, phraseIndex), duration = phraseDuration(settings), barDuration = duration / settings.bars;
  const hits = take.hits.filter(hit => hit.atMs >= start && hit.atMs < start + duration);
  if (!hits.length) return <section className={styles.compareMetrics} aria-label={t("Phrase-shape observations")}><h3>{t("Phrase shape")}</h3><p>{t("No captured drum events are available for phrase-shape observations.")}</p></section>;

  const bars = Array.from({ length: settings.bars }, (_, index) => {
    const barStart = start + index * barDuration;
    const events = hits.filter(hit => hit.atMs >= barStart && hit.atMs < barStart + barDuration);
    const voices = Object.fromEntries(VOICES.map(voice => [voice, events.filter(hit => hit.instrument === voice).length])) as Record<Instrument, number>;
    const velocities = events.flatMap(hit => hit.velocity === undefined ? [] : [hit.velocity]);
    const cells = new Set(events.map(hit => `${hit.instrument}:${Math.max(0, Math.min(15, Math.round((hit.atMs - barStart) / barDuration * 16)))}`));
    return { number: index + 1, events, voices, meanVelocity: velocities.length ? velocities.reduce((sum, velocity) => sum + velocity, 0) / velocities.length : null, cells };
  });
  const reference = bars[0]!.cells;
  const motifBars = bars.slice(1).filter(bar => {
    const union = new Set([...reference, ...bar.cells]);
    if (!union.size) return false;
    const shared = [...reference].filter(cell => bar.cells.has(cell)).length;
    return shared / union.size >= 0.5;
  }).length;
  const voiceCounts = VOICES.map(voice => ({ voice, count: hits.filter(hit => hit.instrument === voice).length })).filter(item => item.count > 0);
  const maxDensity = Math.max(1, ...bars.map(bar => bar.events.length));
  const dynamicBars = bars.filter(bar => bar.meanVelocity !== null);
  const velocityMin = Math.min(...hits.flatMap(hit => hit.velocity === undefined ? [] : [hit.velocity]));
  const velocityMax = Math.max(...hits.flatMap(hit => hit.velocity === undefined ? [] : [hit.velocity]));
  const { stepsPerBar } = meterParts(settings);

  return <section className={styles.compareMetrics} aria-label={t("Phrase-shape observations")}>
    <h3>{t("Phrase shape")}</h3>
    {take.phrases > 1 && <label>{t("Phrase to inspect")}<select value={phraseIndex} onChange={event => setSelectedPhrase(Number(event.target.value))}>{Array.from({ length: take.phrases }, (_, index) => <option value={index} key={index}>{t("Phrase {phrase}", { phrase: index + 1 })}</option>)}</select></label>}
    <p>{t("These are descriptive observations about the captured phrase, not a creativity rating.")}</p>
    <p>{t("Notes per bar")}: {bars.map(bar => `${bar.number}: ${bar.events.length}`).join(" · ")} · {t("{count} of {total} later bars repeat at least half of the first bar’s voice-and-position cells.", { count: motifBars, total: Math.max(0, bars.length - 1) })}</p>
    <figure className={styles.phraseShapeFigure}>
      <figcaption>{t("Drum-event density by bar")}</figcaption>
      <svg viewBox={`0 0 ${Math.max(240, bars.length * 54)} 136`} role="img" aria-label={t("Phrase event density: {data}", { data: bars.map(bar => t("bar {bar}: {hits} notes", { bar: bar.number, hits: bar.events.length })).join(", ") })}>
        <path d={`M20 104H${Math.max(220, bars.length * 54 - 12)}`} fill="none" stroke="currentColor" strokeWidth="1" />
        {bars.map((bar, index) => {
          const x = 34 + index * 54, height = bar.events.length / maxDensity * 80;
          return <g key={bar.number}><rect x={x} y={104 - height} width="28" height={height} rx="3" fill="var(--coral-dark)"><title>{t("Bar {bar}: {hits} notes", { bar: bar.number, hits: bar.events.length })}</title></rect><text x={x + 8} y="124">{bar.number}</text></g>;
        })}
      </svg>
    </figure>
    <p><strong>{t("Drum balance")}:</strong> {voiceCounts.map(item => `${t(item.voice)} ${item.count} (${Math.round(item.count / hits.length * 100)}%)`).join(" · ")}</p>
    {dynamicBars.length > 0 && <p><strong>{t("Captured velocity range")}:</strong> {velocityMin}–{velocityMax} · {t("Mean velocity by bar")}: {bars.map(bar => bar.meanVelocity === null ? `${bar.number}: —` : `${bar.number}: ${Math.round(bar.meanVelocity)}`).join(" · ")}</p>}
    {!dynamicBars.length && <p>{t("Velocity was not captured for this take.")}</p>}
    <small>{t("Bar positions are grouped into sixteen equal display cells for comparison; swing and microtiming remain visible in notation and playback.")}</small>
    <span className={styles.visuallyHidden}>{t("The phrase contains {hits} notes across {bars} bars and {voices} drum voices. Each bar spans {steps} sixteenth-note positions.", { hits: hits.length, bars: settings.bars, voices: voiceCounts.length, steps: stepsPerBar })}</span>
  </section>;
}
