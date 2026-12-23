"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createDrumAudio, type DrumAudio } from "@/lib/audio";
import { improvisationPhraseSettings, improvisationSoundInstrument, phraseDuration, playerPhraseStart, type ImprovisationSettings, type ImprovisationTake } from "@/lib/improvisation";
import { useLocalization } from "./LocalizationProvider";
import styles from "./ImprovisationStudio.module.css";

export function ImprovisationLiveLooper({ takes, disabled, onPreparePass }: { takes: ImprovisationTake[]; disabled: boolean; onPreparePass: (settings: ImprovisationSettings) => void }) {
  const { t } = useLocalization();
  const available = useMemo(() => takes.filter(take => take.hits.length > 0), [takes]);
  const [takeId, setTakeId] = useState(""), [phrase, setPhrase] = useState(0), [playing, setPlaying] = useState(false), [loopNumber, setLoopNumber] = useState(0), [status, setStatus] = useState("");
  const audio = useRef<DrumAudio | null>(null), timer = useRef<ReturnType<typeof setInterval> | null>(null), token = useRef(0);
  const take = available.find(item => item.id === takeId) ?? available[0];
  const phraseIndex = take ? Math.min(phrase, take.phrases - 1) : 0;
  const phraseSettings = take ? improvisationPhraseSettings(take.settings, phraseIndex) : null;

  const stop = useCallback(() => {
    token.current += 1;
    if (timer.current) clearInterval(timer.current);
    timer.current = null; audio.current?.close(); audio.current = null; setPlaying(false); setLoopNumber(0);
  }, []);
  useEffect(() => {
    const hidden = () => { if (document.hidden) { stop(); setStatus(t("Live loop stopped while the page was in the background.")); } };
    document.addEventListener("visibilitychange", hidden);
    return () => { document.removeEventListener("visibilitychange", hidden); stop(); };
  }, [stop, t]);

  const start = async () => {
    if (!take || !phraseSettings) return;
    stop(); const request = token.current; setPlaying(true); setStatus(t("Loading loop…"));
    try {
      const player = createDrumAudio(take.settings.kitMix, undefined, () => { if (request === token.current) { stop(); setStatus(t("Live loop audio was interrupted.")); } });
      audio.current = player;
      if (!player || !await player.ready || request !== token.current) { if (request === token.current) { stop(); setStatus(t("Drum sounds could not load for the live loop.")); } return; }
      const duration = phraseDuration(phraseSettings), startAt = playerPhraseStart(take.settings, phraseIndex), endAt = startAt + duration;
      const events = take.hits.filter(hit => hit.atMs >= startAt && hit.atMs < endAt).map(hit => ({ atMs: hit.atMs - startAt, hit }));
      if (!events.length) { stop(); setStatus(t("This phrase has no captured drum events to loop.")); return; }
      const epoch = performance.now() + 120, scheduled = new Set<string>();
      let announcedCycle = -1;
      setStatus(t("Loop is ready; start an improvisation session over it when you are ready."));
      const tick = () => {
        if (request !== token.current) return;
        const now = performance.now(), elapsed = now - epoch;
        const cycle = Math.max(0, Math.floor(elapsed / duration));
        if (cycle !== announcedCycle) { announcedCycle = cycle; setLoopNumber(cycle + 1); }
        for (let index = Math.max(0, cycle - 1); index <= cycle + 1; index++) for (let eventIndex = 0; eventIndex < events.length; eventIndex++) {
          const event = events[eventIndex], at = epoch + index * duration + event.atMs;
          const key = `${index}:${eventIndex}`;
          if (scheduled.has(key) || at < now - 30 || at > now + 120) continue;
          scheduled.add(key); player.scheduleHit(improvisationSoundInstrument(event.hit), at, false, event.hit.velocity);
        }
        if (scheduled.size > events.length * 4) for (const key of scheduled) if (Number(key.split(":")[0]) < cycle - 2) scheduled.delete(key);
      };
      tick(); timer.current = setInterval(tick, 20);
    } catch {
      if (request === token.current) { stop(); setStatus(t("Could not start the live loop. Try again.")); }
    }
  };

  const preparePass = () => {
    if (!take || !phraseSettings) return;
    onPreparePass({ ...phraseSettings, mode: "guided", phrases: 4, openEnded: false, prompt: "free", cyclePrompts: false, challenge: "none", motifTask: undefined, entry: "none", exchangePlan: [], sectionLoop: null, bass: false, haptics: phraseSettings.haptics });
    setStatus(t("Setup loaded. Keep the live loop running, then start the session to improvise over it."));
  };

  return <section className="card" aria-label={t("Live phrase looper")}>
    <h2>{t("Live phrase looper")}</h2>
    <p>{t("Loop a captured phrase while you improvise in a separate session. The loop has its own stop control and stops when the page is hidden.")}</p>
    {!available.length ? <p>{t("Save a captured take first to use it as a live loop.")}</p> : <div className={styles.settings}>
      <label>{t("Loop source take")}<select value={take?.id ?? ""} disabled={disabled || playing} onChange={event => { setTakeId(event.target.value); setPhrase(0); }}><option value="">{t("Choose a take")}</option>{available.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      {take && <label>{t("Loop phrase")}<select value={phraseIndex} disabled={disabled || playing} onChange={event => setPhrase(Number(event.target.value))}>{Array.from({ length: take.phrases }, (_, index) => <option key={index} value={index}>{t("Phrase {phrase}", { phrase: index + 1 })}</option>)}</select></label>}
      {playing ? <button type="button" className="button-secondary" onClick={() => { stop(); setStatus(t("Live loop stopped.")); }}>{t("Stop live loop")}</button> : <button type="button" className="button" disabled={!take || !phraseSettings} onClick={() => void start()}>{t("Start live loop")}</button>}
      <button type="button" className="button-secondary" disabled={disabled || !take} onClick={preparePass}>{t("Prepare an improvisation over this loop")}</button>
      {playing && <strong>{t("Loop {number}", { number: loopNumber })}</strong>}
    </div>}
    <p role="status" aria-live="polite">{status}</p>
  </section>;
}
