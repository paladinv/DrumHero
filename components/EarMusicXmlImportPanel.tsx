"use client";

import { useMemo, useRef, useState } from "react";
import { createTrainerPatternsFromMusicXmlPreview, previewMusicXmlImport, readMusicXmlFile, type TrainerMusicXmlMapping } from "@/lib/song-builder-musicxml-import";
import { EAR_METERS, type EarChallengeItem, type EarMeter } from "@/lib/ear-training";
import type { Instrument } from "@/lib/types";
import { useLocalization } from "@/components/LocalizationProvider";
import { TrainerNotationView } from "@/components/TrainerNotationView";
import styles from "@/components/RhythmEarTraining.module.css";

const VOICES: Instrument[] = ["kick", "snare", "hihat", "tom", "crash"];

function defaultVoice(voice: string | null): Instrument | "ignore" {
  if (voice === "kick" || voice === "snare" || voice === "tom" || voice === "crash") return voice;
  if (voice === "hihat" || voice === "openhat" || voice === "ride" || voice === "rimshot") return voice === "rimshot" ? "snare" : "hihat";
  return "ignore";
}

export function EarMusicXmlImportPanel({ disabled, onSave }: { disabled?: boolean; onSave: (item: EarChallengeItem) => void }) {
  const { t } = useLocalization();
  const input = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<ReturnType<typeof previewMusicXmlImport> | null>(null);
  const [mapping, setMapping] = useState<TrainerMusicXmlMapping>({});
  const [firstMeasure, setFirstMeasure] = useState(1);
  const [lastMeasure, setLastMeasure] = useState(1);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const rangeOptions = useMemo(() => {
    if (!preview) return [];
    const first = preview.measures[firstMeasure - 1];
    if (!first || !EAR_METERS.includes(first.meter as EarMeter)) return [];
    const options = [firstMeasure];
    const next = preview.measures[firstMeasure];
    if (next && next.meter === first.meter && next.bpm === first.bpm) options.push(firstMeasure + 1);
    return options;
  }, [firstMeasure, preview]);

  const previewResult = useMemo(() => {
    if (!preview || !rangeOptions.includes(lastMeasure)) return null;
    try { return createTrainerPatternsFromMusicXmlPreview(preview, mapping, firstMeasure, lastMeasure); }
    catch { return null; }
  }, [firstMeasure, lastMeasure, mapping, preview, rangeOptions]);

  const load = async (file?: File) => {
    if (!file) return;
    setBusy(true); setError(""); setPreview(null);
    try {
      const parsed = previewMusicXmlImport(await readMusicXmlFile(file), file.name.replace(/\.(mxl|musicxml|xml)$/i, ""));
      const firstSupportedIndex = parsed.measures.findIndex(measure => EAR_METERS.includes(measure.meter as EarMeter));
      if (firstSupportedIndex < 0) throw new Error("The score has no measures in a supported ear-training meter.");
      setPreview(parsed); setFirstMeasure(firstSupportedIndex + 1); setLastMeasure(firstSupportedIndex + 1);
      setMapping(Object.fromEntries(parsed.sources.map(source => [source.id, defaultVoice(source.defaultVoice)])));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not read that MusicXML score.");
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  };

  const savePassage = () => {
    if (!preview || !previewResult || disabled) return;
    const measure = preview.measures[firstMeasure - 1];
    const bars = (lastMeasure - firstMeasure + 1) as 1 | 2;
    if (!measure || !EAR_METERS.includes(measure.meter as EarMeter)) return;
    const { pattern } = previewResult;
    onSave({
      id: crypto.randomUUID(), level: "groove", meter: measure.meter as EarMeter, feel: "straight", bars,
      style: "free", complexity: 2,
      pattern: {
        id: `ear-musicxml-${crypto.randomUUID()}`, name: pattern.name, level: pattern.level, description: pattern.description,
        beats: pattern.beats, subdivision: pattern.subdivision, defaultBpm: pattern.defaultBpm, tempoRange: pattern.tempoRange,
        ...(pattern.tupletLabel ? { tupletLabel: pattern.tupletLabel } : {}), ...(pattern.tupletGroupSteps ? { tupletGroupSteps: pattern.tupletGroupSteps } : {}),
        hits: pattern.hits,
      },
    });
    setError("");
  };

  return <section className={`card ${styles.builder}`} aria-label={t("Import a score as an ear-training rhythm")}>
    <span className="eyebrow">{t("Notation to listening practice")}</span>
    <h3>{t("Import a MusicXML passage")}</h3>
    <p>{t("Choose one or two measures from a score, map the drum parts, and save the notation as a challenge-pack rhythm. The score stays on this device.")}</p>
    <input ref={input} className="visually-hidden" type="file" accept=".mxl,.musicxml,.xml,application/xml,text/xml" aria-label={t("Choose MusicXML for ear training")} onChange={event => { void load(event.currentTarget.files?.[0]); }} />
    <button type="button" className="button-secondary" disabled={disabled || busy} onClick={() => input.current?.click()}>{t(busy ? "Reading score…" : "Choose MusicXML score")}</button>
    {error ? <p role="alert">{t(error)}</p> : null}
    {preview ? <div className={styles.packPreview}>
      <h4>{preview.title}</h4>
      <p>{preview.measures.length} {t("measures")} · {preview.notes.length} {t("percussion notes")} · {preview.sources.length} {t("source instruments")}</p>
      <div className={styles.builderControls}>
        <label>{t("First measure")}<select value={firstMeasure} disabled={disabled} onChange={event => { const next = Number(event.target.value); setFirstMeasure(next); setLastMeasure(next); }}>
          {preview.measures.map((item, index) => <option key={index + 1} value={index + 1}>{t("Measure {measure}", { measure: index + 1 })} · {t(item.meter)} · {item.bpm} BPM</option>)}
        </select></label>
        <label>{t("Last measure")}<select value={rangeOptions.includes(lastMeasure) ? lastMeasure : firstMeasure} disabled={disabled || rangeOptions.length < 2} onChange={event => setLastMeasure(Number(event.target.value))}>
          {rangeOptions.map(number => <option key={number} value={number}>{t("Measure {measure}", { measure: number })}</option>)}
        </select></label>
      </div>
      <fieldset className={styles.midiNoteMap} disabled={disabled}>
        <legend>{t("Map score parts to drum voices")}</legend>
        {preview.sources.map(source => <label key={source.id}>{source.label} · {source.count} {t("notes")}
          <select value={mapping[source.id] ?? "ignore"} onChange={event => { setMapping(current => ({ ...current, [source.id]: event.target.value as Instrument | "ignore" })); }}>
            <option value="ignore">{t("Ignore")}</option>{VOICES.map(voice => <option key={voice} value={voice}>{t(voice)}</option>)}
          </select>
        </label>)}
      </fieldset>
      {previewResult ? <>
        <p>{previewResult.noteCount} {t("mapped notes")} · {previewResult.ignoredNoteCount} {t("ignored notes")} · {t("Measures {first}–{last}", { first: firstMeasure, last: lastMeasure })}</p>
        <TrainerNotationView pattern={previewResult.pattern} meter={preview.measures[firstMeasure - 1]!.meter as EarMeter} tupletLabel={previewResult.pattern.tupletLabel} showRhythmStems />
        {previewResult.warnings.length ? <details><summary>{t("Review score import notes")} · {previewResult.warnings.length}</summary><ul>{previewResult.warnings.map(warning => <li key={warning}>{t(warning)}</li>)}</ul></details> : null}
        {previewResult.pattern.hits.length > 96 ? <p role="alert">{t("A challenge pack rhythm can contain up to 96 distinct notes. Choose a shorter passage or map fewer parts.")}</p> : null}
        <button className="button" type="button" disabled={disabled || previewResult.noteCount === 0 || previewResult.pattern.hits.length > 96} onClick={savePassage}>{t("Save notation to a challenge pack")}</button>
      </> : <p>{t("Choose a supported meter and map at least one drum part to preview the score.")}</p>}
      {preview.warnings.length ? <details><summary>{t("Source score findings")} · {preview.warnings.length}</summary><ul>{preview.warnings.map(warning => <li key={warning}>{t(warning)}</li>)}</ul></details> : null}
    </div> : null}
  </section>;
}
