"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createDrumAudio, type DrumAudio } from "@/lib/audio";
import { improvisationPhraseSettings, improvisationSoundInstrument, meterParts, phraseDuration, playerPhraseStart, type ImprovisationPosition, type ImprovisationTake } from "@/lib/improvisation";
import { improvisationTakeMetrics } from "@/lib/improvisation-comparison";
import { useLocalization } from "./LocalizationProvider";
import { ImprovisationNotation } from "./ImprovisationNotation";
import styles from "./ImprovisationStudio.module.css";

function monotonicNow() { return performance.now(); }

function PhraseScore({ take, phrase, label }: { take: ImprovisationTake; phrase: number; label: string }) {
  const settings = improvisationPhraseSettings(take.settings, phrase);
  const position: ImprovisationPosition = { phase: "complete", elapsedMs: playerPhraseStart(take.settings, phrase) + phraseDuration(settings), phrase, bar: settings.bars, beat: meterParts(settings).numerator, prompt: settings.prompt, warning: false, activePlayer: settings.mode === "duet" ? phrase % 2 + 1 : settings.mode === "ensemble" ? phrase % settings.ensemblePlayers.length + 1 : null };
  return <div className={styles.compareScore}>
    <h3>{label} · {take.name}</h3>
    <p>{settings.meter} · {settings.bars} bars · {settings.bpm} BPM · {settings.prompt}</p>
    <ImprovisationNotation settings={take.settings} drummerSettings={take.drummerSettings?.[phrase] ?? settings} position={position} hits={take.hits} completedTake={take} />
  </div>;
}

export function ImprovisationTakeCompare({ takes }: { takes: ImprovisationTake[] }) {
  const { t, formatDate } = useLocalization();
  const [aId, setAId] = useState(""), [bId, setBId] = useState("");
  const [aPhrase, setAPhrase] = useState(0), [bPhrase, setBPhrase] = useState(0);
  const [playing, setPlaying] = useState(false), [status, setStatus] = useState("");
  const audio = useRef<DrumAudio | null>(null), timer = useRef<number | null>(null), token = useRef(0);
  const takeA = takes.find(take => take.id === aId);
  const takeB = takes.find(take => take.id === bId);
  const safeAPhrase = takeA ? Math.min(aPhrase, takeA.phrases - 1) : 0;
  const safeBPhrase = takeB ? Math.min(bPhrase, takeB.phrases - 1) : 0;
  const stop = useCallback(() => {
    token.current += 1;
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    audio.current?.close();
    audio.current = null;
    setPlaying(false);
  }, []);
  useEffect(() => {
    const hidden = () => { if (document.hidden) { stop(); setStatus(t("A/B playback stopped because the page was hidden.")); } };
    document.addEventListener("visibilitychange", hidden);
    return () => { document.removeEventListener("visibilitychange", hidden); stop(); };
  }, [stop, t]);

  const play = async (choice: "a" | "b" | "ab") => {
    const selected = choice === "a" ? [[takeA, safeAPhrase] as const] : choice === "b" ? [[takeB, safeBPhrase] as const] : [[takeA, safeAPhrase] as const, [takeB, safeBPhrase] as const];
    if (selected.some(([take]) => !take)) return;
    stop();
    const request = token.current;
    setPlaying(true); setStatus(t("Loading take playback…"));
    try {
      const firstTake = selected[0]?.[0];
      const player = createDrumAudio(firstTake?.settings.kitMix, undefined, () => { if (request === token.current) { stop(); setStatus(t("Take comparison audio was interrupted.")); } });
      audio.current = player;
      if (!player || !await player.ready || request !== token.current) { if (request === token.current) { stop(); setStatus(t("Take comparison audio could not load.")); } return; }
      const epoch = monotonicNow() + 100;
      let offset = 0;
      for (const [take, phrase] of selected) {
        if (!take) continue;
        const settings = improvisationPhraseSettings(take.settings, phrase);
        const start = playerPhraseStart(take.settings, phrase), end = start + phraseDuration(settings);
        for (const hit of take.hits) {
          if (hit.atMs >= start && hit.atMs < end) player.scheduleHit(improvisationSoundInstrument(hit), epoch + offset + hit.atMs - start, false, hit.velocity);
        }
        offset += phraseDuration(settings) + 500;
      }
      setStatus(choice === "ab" ? t("Playing A, then B. Each phrase uses its saved tempo; both use Take A’s drum mix.") : t("Playing {take}.", { take: choice.toUpperCase() }));
      timer.current = window.setTimeout(() => { if (request === token.current) { stop(); setStatus(t("Take comparison playback complete.")); } }, Math.max(0, epoch - monotonicNow()) + offset + 250);
    } catch {
      if (request === token.current) { stop(); setStatus(t("Take comparison audio could not load.")); }
    }
  };

  const metricsA = useMemo(() => takeA ? improvisationTakeMetrics(takeA, safeAPhrase) : null, [takeA, safeAPhrase]);
  const metricsB = useMemo(() => takeB ? improvisationTakeMetrics(takeB, safeBPhrase) : null, [takeB, safeBPhrase]);
  const delta = (a: number | null, b: number | null) => a === null || b === null ? null : b - a;
  const formatMsDelta = (value: number | null) => value === null ? t("No timing evidence") : `${value > 0 ? "+" : ""}${value} ms`;
  const formatCountDelta = (value: number | null) => value === null ? t("Not comparable") : `${value > 0 ? "+" : ""}${value}`;

  return <section className="card" aria-label={t("Compare improvisation takes")}>
    <h2>{t("Compare takes")}</h2>
    <p>{t("Review two saved responses side by side. Timing distance and prompt-specific backbeat coverage are separate observations, not a creativity rating.")}</p>
    {takes.length < 2 ? <p>{t("Save at least two captured takes to compare their notation, playback, and phrase details.")}</p> : <>
      <div className={styles.settings}>
        <label>{t("Take A")}<select disabled={playing} value={takeA ? aId : ""} onChange={event => { setAId(event.target.value); setAPhrase(0); }}><option value="">{t("Choose a take")}</option>{takes.map(take => <option key={take.id} value={take.id}>{take.name} · {formatDate(new Date(take.createdAt), true)}</option>)}</select></label>
        {takeA && <label>{t("Phrase A")}<select disabled={playing} value={safeAPhrase} onChange={event => setAPhrase(Number(event.target.value))}>{Array.from({ length: takeA.phrases }, (_, index) => <option key={index} value={index}>{t("Phrase {phrase}", { phrase: index + 1 })}</option>)}</select></label>}
        <label>{t("Take B")}<select disabled={playing} value={takeB ? bId : ""} onChange={event => { setBId(event.target.value); setBPhrase(0); }}><option value="">{t("Choose a take")}</option>{takes.map(take => <option key={take.id} value={take.id}>{take.name} · {formatDate(new Date(take.createdAt), true)}</option>)}</select></label>
        {takeB && <label>{t("Phrase B")}<select disabled={playing} value={safeBPhrase} onChange={event => setBPhrase(Number(event.target.value))}>{Array.from({ length: takeB.phrases }, (_, index) => <option key={index} value={index}>{t("Phrase {phrase}", { phrase: index + 1 })}</option>)}</select></label>}
      </div>
      {takeA && takeB && <>
        {takeA.id === takeB.id && safeAPhrase === safeBPhrase ? <p>{t("Choose two different takes or phrases for a useful A/B comparison.")}</p> : <>
          <div className={styles.compareScores}><PhraseScore take={takeA} phrase={safeAPhrase} label={t("Take A")} /><PhraseScore take={takeB} phrase={safeBPhrase} label={t("Take B")} /></div>
          <div className={styles.compareMetrics} aria-label={t("Phrase metric comparison")}>
            <h3>{t("Phrase observations")}</h3>
            <p>{t("Timing distance from each take’s nearest timing position")} · A: {metricsA?.timingDistanceMs === null ? t("No timing evidence") : `${metricsA?.timingDistanceMs} ms`} · B: {metricsB?.timingDistanceMs === null ? t("No timing evidence") : `${metricsB?.timingDistanceMs} ms`} · {t("change B minus A")}: {formatMsDelta(delta(metricsA?.timingDistanceMs ?? null, metricsB?.timingDistanceMs ?? null))}</p>
            <p>{t("Beat-1 entry")} · A: {takeA.settings.entry === "none" ? t("No required entry") : metricsA?.entryOffsetMs === null ? t("not captured") : `${metricsA?.entryOffsetMs} ms`} · B: {takeB.settings.entry === "none" ? t("No required entry") : metricsB?.entryOffsetMs === null ? t("not captured") : `${metricsB?.entryOffsetMs} ms`}</p>
            {(metricsA?.backbeats || metricsB?.backbeats) && <p>{t("Backbeat coverage")} · A: {metricsA?.backbeats ? `${metricsA.backbeats.matched}/${metricsA.backbeats.total}` : t("Not requested")} · B: {metricsB?.backbeats ? `${metricsB.backbeats.matched}/${metricsB.backbeats.total}` : t("Not requested")} · {t("change B minus A")}: {formatCountDelta(metricsA?.backbeats && metricsB?.backbeats ? delta(metricsA.backbeats.matched, metricsB.backbeats.matched) : null)}</p>}
            <p>{t("Notes played")} · A: {metricsA?.noteCount ?? 0} · B: {metricsB?.noteCount ?? 0}</p>
            <small>{t("A lower timing distance means the hits sit closer to that take’s timing grid. Extra notes are not deducted.")}</small>
          </div>
        </>}
        <div className={styles.transport}>
          {playing ? <button type="button" className="button-secondary" onClick={() => { stop(); setStatus(t("Take comparison stopped.")); }}>{t("Stop comparison")}</button> : <>
            <button type="button" className="button-secondary" onClick={() => void play("a")}>{t("Play A")}</button>
            <button type="button" className="button-secondary" onClick={() => void play("b")}>{t("Play B")}</button>
            <button type="button" className="button-secondary" disabled={takeA.id === takeB.id && safeAPhrase === safeBPhrase} onClick={() => void play("ab")}>{t("Play A then B")}</button>
          </>}
        </div>
        <p role="status">{status}</p>
      </>}
    </>}
  </section>;
}
