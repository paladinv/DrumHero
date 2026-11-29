"use client";

import { useEffect, useRef, useState } from "react";
import { IMPROVISATION_METERS, normalizeImprovisationSettings, type ImprovisationPrompt, type ImprovisationSettings } from "@/lib/improvisation";
import { readSongProjectFile } from "@/lib/song-builder-project";
import { meterBeats, sectionClips } from "@/lib/song-builder";
import { readActiveSongLibrary, type DrumSong, type SongSection } from "@/lib/song-library";
import { useLocalization } from "./LocalizationProvider";
import styles from "./ImprovisationStudio.module.css";

type PlannedSection = { name: string; kind: SongSection["kind"]; meter: ImprovisationSettings["meter"]; bpm: number; bars: 2 | 4 | 8; prompt: ImprovisationPrompt };

function closestPhraseLength(bars: number): 2 | 4 | 8 {
  return ([2, 4, 8] as const).reduce((best, value) => Math.abs(value - bars) < Math.abs(best - bars) ? value : best, 2);
}

function sectionBars(song: DrumSong, section: SongSection) {
  const meter = section.meter || song.meter;
  const quarterNotesPerBar = meterBeats(meter);
  const partById = new Map(section.parts.map(part => [part.id, part]));
  const clips = sectionClips(section);
  const totalBeats = clips.length
    ? clips.reduce((total, clip) => total + (partById.get(clip.partId)?.beats ?? 0) * clip.repeats, 0)
    : section.parts.reduce((total, part) => total + part.beats, 0);
  const repeatedBars = totalBeats / quarterNotesPerBar * (section.repeats ?? 1);
  return closestPhraseLength(Math.max(2, Math.min(8, Math.round(repeatedBars || 4))));
}

function promptForSection(kind: SongSection["kind"]): ImprovisationPrompt {
  if (kind === "verse") return "backbeat";
  if (kind === "chorus") return "two-voices";
  if (kind === "bridge") return "space";
  if (kind === "outro") return "resolution";
  if (kind === "fill") return "motif";
  return "free";
}

function practiceSections(song: DrumSong): PlannedSection[] {
  return song.sections.slice(0, 8).map(section => {
    const meter = IMPROVISATION_METERS.includes((section.meter || song.meter) as ImprovisationSettings["meter"])
      ? (section.meter || song.meter) as ImprovisationSettings["meter"] : "4/4";
    return {
      name: section.name || section.kind,
      kind: section.kind,
      meter,
      bpm: Math.max(40, Math.min(200, Math.round(section.bpm || song.bpm || 80))),
      bars: sectionBars(song, section),
      prompt: promptForSection(section.kind)
    };
  });
}

export function ImprovisationSongForm({ disabled, settings, onApply }: { disabled: boolean; settings: ImprovisationSettings; onApply: (settings: ImprovisationSettings) => void }) {
  const { t } = useLocalization();
  const fileInput = useRef<HTMLInputElement>(null);
  const [songName, setSongName] = useState("");
  const [sections, setSections] = useState<PlannedSection[]>([]);
  const [librarySongs, setLibrarySongs] = useState<DrumSong[]>([]);
  const [librarySongId, setLibrarySongId] = useState("");
  const [status, setStatus] = useState("");

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try { setLibrarySongs(readActiveSongLibrary().songs.filter(song => !song.archived)); } catch { setLibrarySongs([]); }
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  const selectSong = (song: DrumSong) => {
    const plan = practiceSections(song);
    if (!plan.length) { setStatus(t("This song has no sections to practise.")); return; }
    setLibrarySongId(song.id); setSongName(song.title); setSections(plan); setStatus(t("Loaded song form: {title}.", { title: song.title }));
  };

  const importProject = async (file?: File) => {
    if (!file) return;
    if (file.size > 10_000_000) { setStatus(t("Song project files must be smaller than 10 MB for session planning.")); return; }
    try {
      const project = readSongProjectFile(JSON.parse(await file.text()));
      if (!project) throw new Error(t("This is not a supported Drum Hero song project."));
      const plan = practiceSections(project.song);
      if (!plan.length) throw new Error(t("This song project has no sections to practise."));
      setLibrarySongId(""); setSongName(project.song.title); setSections(plan);
      setStatus(project.song.sections.length > 8
        ? t("Loaded {title}. The first eight sections are ready to practise.", { title: project.song.title })
        : t("Loaded song form: {title}.", { title: project.song.title }));
    } catch (error) {
      setSongName(""); setSections([]); setStatus(error instanceof Error ? error.message : t("Could not read this song project."));
    }
    if (fileInput.current) fileInput.current.value = "";
  };

  const applyPlan = () => {
    if (!sections.length) return;
    const first = sections[0]!;
    const exchangePlan = sections.map(section => ({ name: section.name, meter: section.meter, bpm: section.bpm, bars: section.bars, prompt: section.prompt }));
    onApply(normalizeImprovisationSettings({ ...settings, mode: "trading", openEnded: false, phrases: sections.length as ImprovisationSettings["phrases"], meter: first.meter, bpm: first.bpm, bars: first.bars, prompt: first.prompt, cyclePrompts: false, exchangePlan, sectionLoop: null, challenge: "none", motifTask: undefined, intention: t("Song form: {title}", { title: songName }) }));
    setStatus(t("Song-form practice loaded. Each section uses its mapped phrase length, meter, tempo, and prompt."));
  };

  return <section className={styles.challengeBuilder} aria-label={t("Song-form improvisation planner")}>
    <h3>{t("Build practice from a song form")}</h3>
    <p>{t("Import a Drum Hero Song Builder project to turn its sections into a trading plan. Section names, meter, tempo, and length are used; backing audio is not imported.")}</p>
    {librarySongs.length > 0 && <label>{t("Choose a saved song")}<select value={librarySongId} disabled={disabled} onChange={event => { const song = librarySongs.find(item => item.id === event.target.value); if (song) selectSong(song); else { setLibrarySongId(""); setSections([]); } }}><option value="">{t("Select from your Song Builder library")}</option>{librarySongs.map(song => <option key={song.id} value={song.id}>{song.title} · {song.artist}</option>)}</select></label>}
    <div className={styles.transport}>
      <button type="button" className="button-secondary" disabled={disabled} onClick={() => fileInput.current?.click()}>{t("Choose song project")}</button>
      <input ref={fileInput} type="file" accept="application/json,.json" aria-label={t("Choose a Drum Hero song project")}
        onChange={event => void importProject(event.currentTarget.files?.[0])} hidden />
      {sections.length > 0 && <button type="button" className="button" disabled={disabled} onClick={applyPlan}>{t("Load section trading plan")}</button>}
    </div>
    {sections.length > 0 && <ol className={styles.history} aria-label={t("Sections in the improvisation plan")}>{sections.map((section, index) => <li key={`${section.name}-${index}`}><strong>{section.name}</strong> · {section.meter} · {section.bpm} BPM · {section.bars} {t("bars")} · {t(section.prompt === "backbeat" ? "Keep a steady snare backbeat" : section.prompt === "two-voices" ? "Use only kick and snare" : section.prompt === "space" ? "Leave the final beat empty" : section.prompt === "resolution" ? "Finish with a clear resolution" : section.prompt === "motif" ? "Repeat a motif, then change its ending" : "Free exploration")}</li>)}</ol>}
    <p role="status" aria-live="polite">{status}</p>
  </section>;
}
