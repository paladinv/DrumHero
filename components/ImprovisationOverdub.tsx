"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createDrumAudio, type DrumAudio } from "@/lib/audio";
import { improvisationPhraseSettings, improvisationSoundInstrument, phraseDuration, playerPhraseStart, type ImprovisationSettings, type ImprovisationTake } from "@/lib/improvisation";
import { learnerStorageKey } from "@/lib/learner-profiles";
import { useLocalization } from "./LocalizationProvider";
import styles from "./ImprovisationStudio.module.css";

const OVERDUBS_KEY = "drum-hero:improvisation-overdubs:v1";
type OverdubLayer = { id: string; takeId: string; phrase: number; muted: boolean };
type OverdubProject = { id: string; name: string; createdAt: string; meter: string; bars: number; bpm: number; layers: OverdubLayer[] };

function readProjects(raw: string | null): OverdubProject[] {
  try {
    const value = JSON.parse(raw ?? "null");
    if (value?.version !== 1 || !Array.isArray(value.projects)) return [];
    return value.projects.slice(-8).flatMap((item: unknown) => {
      if (!item || typeof item !== "object") return [];
      const project = item as Partial<OverdubProject>;
      if (typeof project.id !== "string" || typeof project.name !== "string" || typeof project.createdAt !== "string" || typeof project.meter !== "string" || !Number.isInteger(project.bars) || !Number.isFinite(project.bpm) || !Array.isArray(project.layers)) return [];
      const layers = project.layers.slice(0, 8).flatMap(layer => layer && typeof layer.id === "string" && typeof layer.takeId === "string" && Number.isInteger(layer.phrase) && layer.phrase >= 0 ? [{ id: layer.id, takeId: layer.takeId, phrase: layer.phrase, muted: layer.muted === true }] : []);
      return [{ id: project.id, name: project.name.slice(0, 80), createdAt: project.createdAt, meter: project.meter, bars: Math.max(1, Math.min(8, project.bars!)), bpm: Math.max(40, Math.min(200, project.bpm!)), layers }];
    });
  } catch { return []; }
}

export function ImprovisationOverdub({ profileId, takes, onPreparePass }: { profileId: string; takes: ImprovisationTake[]; onPreparePass: (settings: ImprovisationSettings) => void }) {
  const { t, formatDate } = useLocalization();
  const key = learnerStorageKey(OVERDUBS_KEY, profileId);
  const [projects, setProjects] = useState<OverdubProject[]>([]), [loaded, setLoaded] = useState(false), [activeId, setActiveId] = useState("");
  const [takeId, setTakeId] = useState(""), [phrase, setPhrase] = useState(0), [soloId, setSoloId] = useState(""), [playing, setPlaying] = useState(false), [status, setStatus] = useState("");
  const audio = useRef<DrumAudio | null>(null), timer = useRef<number | null>(null), token = useRef(0);
  const take = takes.find(item => item.id === takeId);
  const active = projects.find(project => project.id === activeId);
  const takeOptions = useMemo(() => takes.filter(item => item.hits.length > 0), [takes]);
  const stop = useCallback(() => {
    token.current += 1;
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null; audio.current?.close(); audio.current = null; setPlaying(false);
  }, []);

  useEffect(() => {
    const timerId = window.setTimeout(() => {
      try { setProjects(readProjects(localStorage.getItem(key))); } catch { setProjects([]); }
      setLoaded(true);
    }, 0);
    return () => window.clearTimeout(timerId);
  }, [key]);
  useEffect(() => {
    const visibility = () => { if (document.hidden) { stop(); setStatus(t("Overdub playback stopped because the page was hidden.")); } };
    document.addEventListener("visibilitychange", visibility);
    return () => { document.removeEventListener("visibilitychange", visibility); stop(); };
  }, [stop, t]);

  const updateProjects = (next: OverdubProject[]) => {
    setProjects(next);
    if (!loaded) return;
    try { localStorage.setItem(key, JSON.stringify({ version: 1, projects: next.slice(-8) })); }
    catch { setStatus(t("Could not save this overdub arrangement on this profile.")); }
  };

  const addProject = () => {
    if (!take || projects.length >= 8) return;
    const settings = improvisationPhraseSettings(take.settings, phrase);
    const project: OverdubProject = {
      id: crypto.randomUUID(), name: `${take.name} · ${t("overdub")}`, createdAt: new Date().toISOString(), meter: settings.meter, bars: settings.bars, bpm: settings.bpm,
      layers: [{ id: crypto.randomUUID(), takeId: take.id, phrase, muted: false }]
    };
    updateProjects([...projects, project]); setActiveId(project.id); setSoloId(""); setStatus(t("Created an overdub from {take}, phrase {phrase}.", { take: take.name, phrase: phrase + 1 }));
  };

  const addLayer = () => {
    if (!active || !take || active.layers.length >= 8) return;
    const phraseSettings = improvisationPhraseSettings(take.settings, phrase);
    if (phraseSettings.meter !== active.meter || phraseSettings.bars !== active.bars) {
      setStatus(t("Choose a phrase with the same meter and bar length as this overdub.")); return;
    }
    updateProjects(projects.map(project => project.id === active.id ? { ...project, layers: [...project.layers, { id: crypto.randomUUID(), takeId: take.id, phrase, muted: false }] } : project));
    setSoloId(""); setStatus(t("Added {take}, phrase {phrase}, as a new layer.", { take: take.name, phrase: phrase + 1 }));
  };

  const renameProject = (name: string) => {
    if (!active) return;
    updateProjects(projects.map(project => project.id === active.id ? { ...project, name: name.slice(0, 80) } : project));
  };

  const play = async () => {
    if (!active) return;
    const resolved = active.layers.flatMap(layer => {
      const source = takes.find(item => item.id === layer.takeId);
      return source ? [{ layer, source }] : [];
    }).filter(({ layer }) => !layer.muted && (!soloId || layer.id === soloId));
    if (!resolved.length) { setStatus(t("Unmute a layer or choose a valid solo layer before playback.")); return; }
    stop(); const request = token.current; setPlaying(true); setStatus(t("Loading overdub playback…"));
    try {
      const player = createDrumAudio(resolved[0]!.source.settings.kitMix, undefined, () => { if (request === token.current) { stop(); setStatus(t("Overdub playback was interrupted.")); } });
      audio.current = player;
      if (!player || !await player.ready || request !== token.current) { if (request === token.current) { stop(); setStatus(t("Drum sounds could not load for overdub playback.")); } return; }
      const targetSettings: ImprovisationSettings = { ...improvisationPhraseSettings(resolved[0]!.source.settings, resolved[0]!.layer.phrase), meter: active.meter as ImprovisationSettings["meter"], bars: active.bars as 2 | 4 | 8, bpm: active.bpm };
      const targetDuration = phraseDuration(targetSettings), epoch = performance.now() + 120;
      for (const { layer, source } of resolved) {
        const sourceSettings = improvisationPhraseSettings(source.settings, layer.phrase), sourceStart = playerPhraseStart(source.settings, layer.phrase), sourceEnd = sourceStart + phraseDuration(sourceSettings);
        const scale = targetDuration / phraseDuration(sourceSettings);
        for (const hit of source.hits) {
          if (hit.atMs < sourceStart || hit.atMs >= sourceEnd) continue;
          player.scheduleHit(improvisationSoundInstrument(hit), epoch + (hit.atMs - sourceStart) * scale, false, hit.velocity);
        }
      }
      setStatus(t("Playing {count} overdub layers.", { count: resolved.length }));
      timer.current = window.setTimeout(() => { if (request === token.current) { stop(); setStatus(t("Overdub playback complete.")); } }, Math.max(0, epoch - performance.now()) + targetDuration + 200);
    } catch {
      if (request === token.current) { stop(); setStatus(t("Overdub playback failed.")); }
    }
  };

  return <section className="card" aria-label={t("Phrase overdub arranger")}>
    <h2>{t("Arrange phrase overdubs")}</h2>
    <p>{t("Save separate performances as takes, then layer compatible phrases, mute or solo a pass, and listen to them together. Drum events stay on this learner profile; no microphone audio is used.")}</p>
    <div className={styles.settings}>
      <label>{t("Source take")}<select value={takeId} disabled={!loaded || playing} onChange={event => { setTakeId(event.target.value); setPhrase(0); }}><option value="">{t("Choose a take")}</option>{takeOptions.map(item => <option key={item.id} value={item.id}>{item.name} · {formatDate(new Date(item.createdAt), true)}</option>)}</select></label>
      {projects.length > 0 && <label>{t("Saved overdub")}<select value={activeId} disabled={playing} onChange={event => { setActiveId(event.target.value); setSoloId(""); }}><option value="">{t("Choose an overdub")}</option>{projects.map(project => <option key={project.id} value={project.id}>{project.name} · {project.bpm} BPM · {formatDate(new Date(project.createdAt), true)}</option>)}</select></label>}
      {take && <label>{t("Source phrase")}<select value={Math.min(phrase, take.phrases - 1)} disabled={playing} onChange={event => setPhrase(Number(event.target.value))}>{Array.from({ length: take.phrases }, (_, index) => <option value={index} key={index}>{t("Phrase {phrase}", { phrase: index + 1 })}</option>)}</select></label>}
      {!active && <button type="button" className="button-secondary" disabled={!loaded || !take || playing || projects.length >= 8} onClick={addProject}>{t("Create overdub from phrase")}</button>}
      {active && <>
        <label>{t("Arrangement name")}<input value={active.name} maxLength={80} disabled={playing} onChange={event => renameProject(event.target.value)} /></label>
        <label>{t("Arrangement tempo · BPM")}<input type="number" min="40" max="200" value={active.bpm} disabled={playing} onChange={event => updateProjects(projects.map(project => project.id === active.id ? { ...project, bpm: Math.max(40, Math.min(200, Math.round(Number(event.target.value) || 40))) } : project))} /></label>
      </>}
    </div>
    {active && <>
      <p>{active.meter} · {active.bars} {t("bars")} · {active.bpm} BPM · {active.layers.length}/8 {t("layers")}</p>
      <ul className={styles.history}>{active.layers.map((layer, index) => {
        const source = takes.find(item => item.id === layer.takeId);
        return <li key={layer.id}><strong>{t("Layer {number}", { number: index + 1 })}</strong> · {source?.name ?? t("Source take deleted")} · {t("Phrase {phrase}", { phrase: layer.phrase + 1 })}
          <div className={styles.transport}><label className={styles.check}><input type="checkbox" disabled={playing} checked={!layer.muted} onChange={event => updateProjects(projects.map(project => project.id === active.id ? { ...project, layers: project.layers.map(item => item.id === layer.id ? { ...item, muted: !event.target.checked } : item) } : project))} />{t("Include layer")}</label>
            <button type="button" className="button-secondary" disabled={playing || !source} aria-pressed={soloId === layer.id} onClick={() => setSoloId(current => current === layer.id ? "" : layer.id)}>{t(soloId === layer.id ? "Clear solo" : "Solo layer")}</button>
            <button type="button" className="button-secondary" disabled={playing || active.layers.length <= 1} onClick={() => { setSoloId(current => current === layer.id ? "" : current); updateProjects(projects.map(project => project.id === active.id ? { ...project, layers: project.layers.filter(item => item.id !== layer.id) } : project)); }}>{t("Remove layer")}</button>
          </div>
        </li>;
      })}</ul>
      <div className={styles.transport}>
        <button type="button" className="button-secondary" disabled={playing || !take || active.layers.length >= 8} onClick={addLayer}>{t("Add selected phrase as layer")}</button>
        <button type="button" className="button-secondary" disabled={playing || projects.length >= 8} onClick={() => {
          const source = takes.find(item => item.id === active.layers[0]?.takeId) ?? take;
          if (!source) { setStatus(t("Choose a saved take before preparing another overdub pass.")); return; }
          onPreparePass({ ...source.settings, mode: "guided", meter: active.meter as ImprovisationSettings["meter"], bars: active.bars as 2 | 4 | 8, bpm: active.bpm, phrases: 1, prompt: "free", cyclePrompts: false, openEnded: false, exchangePlan: [], sectionLoop: null, challenge: "none", motifTask: undefined, entry: "none", intention: t("Overdub pass: {name}", { name: active.name }) });
        }}>{t("Prepare another recording pass")}</button>
        {playing ? <button type="button" className="button-secondary" onClick={() => { stop(); setStatus(t("Overdub playback stopped.")); }}>{t("Stop overdub")}</button> : <button type="button" className="button" onClick={() => void play()}>{t("Play layered phrase")}</button>}
        <button type="button" className="button-secondary" disabled={playing} onClick={() => { updateProjects(projects.filter(project => project.id !== active.id)); setActiveId(""); setSoloId(""); }}>{t("Delete overdub")}</button>
      </div>
    </>}
    <p role="status" aria-live="polite">{status}</p>
  </section>;
}
