"use client";

import { useMemo, useRef, useState } from "react";
import { createTrainerPatternsFromMusicXmlPreview, previewMusicXmlImport, readMusicXmlFile, type MusicXmlPreview, type TrainerMusicXmlMapping } from "@/lib/song-builder-musicxml-import";
import { TRAINER_VOICES, type Groove, type PatternHit, type SongInstrument, type TrainerVoice } from "@/lib/types";
import { TrainerNotationView } from "./TrainerNotationView";

const VOICES: readonly TrainerVoice[] = TRAINER_VOICES;
const VOICE_LABEL: Record<TrainerVoice, string> = { kick: "Kick", snare: "Snare", hihat: "Closed hi-hat", openhat: "Open hi-hat", ride: "Ride", rimshot: "Rimshot", tomHigh: "High tom", tom: "Mid tom", tomLow: "Low tom", crash: "Crash", cowbell: "Cowbell", shaker: "Shaker", tambourine: "Tambourine" };

function trainerVoice(voice: SongInstrument | null): TrainerVoice | null {
  return voice && VOICES.includes(voice as TrainerVoice) ? voice as TrainerVoice : null;
}

export function TrainerMusicXmlImport({ disabled = false, onImport }: { disabled?: boolean; onImport: (pattern: Groove) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<MusicXmlPreview | null>(null);
  const [mapping, setMapping] = useState<TrainerMusicXmlMapping>({});
  const [firstMeasure, setFirstMeasure] = useState(1);
  const [lastMeasure, setLastMeasure] = useState(1);
  const [editVoice, setEditVoice] = useState<TrainerVoice>("snare");
  const [editStep, setEditStep] = useState(0);
  const [scoreCorrections, setScoreCorrections] = useState<{ signature: string; hits: PatternHit[] } | null>(null);
  const [movedNotes, setMovedNotes] = useState<PatternHit[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const previewResult = useMemo(() => {
    if (!preview) return null;
    try { return createTrainerPatternsFromMusicXmlPreview(preview, mapping, firstMeasure, lastMeasure); }
    catch { return null; }
  }, [firstMeasure, lastMeasure, mapping, preview]);

  const rangeOptions = useMemo(() => {
    if (!preview) return [];
    const first = preview.measures[firstMeasure - 1];
    if (!first) return [];
    const options: number[] = [firstMeasure];
    let totalBeats = first.beats;
    for (let index = firstMeasure; index < preview.measures.length && options.length < 8; index += 1) {
      const next = preview.measures[index]!;
      if (next.meter !== first.meter || next.bpm !== first.bpm || totalBeats + next.beats > 32) break;
      totalBeats += next.beats;
      options.push(index + 1);
    }
    return options;
  }, [firstMeasure, preview]);
  const correctionSignature = previewResult ? `${previewResult.pattern.id}:${firstMeasure}:${lastMeasure}:${JSON.stringify(mapping)}` : "";
  const correctedHits = previewResult && scoreCorrections?.signature === correctionSignature ? scoreCorrections.hits : previewResult?.pattern.hits ?? [];
  const correctedPattern = previewResult ? { ...previewResult.pattern, hits: correctedHits } : null;
  const hasCurrentCorrections = scoreCorrections?.signature === correctionSignature;
  const selectedHit = correctedHits.find(hit => hit.instrument === editVoice && hit.step === editStep);

  const clearScoreCorrections = () => {
    setScoreCorrections(null);
    setMovedNotes([]);
  };

  const toggleCorrectedPosition = (step: number) => {
    if (!previewResult || disabled) return;
    setEditStep(step);
    const existing = correctedHits.filter(hit => hit.instrument === editVoice && hit.step === step);
    if (existing.length) {
      setMovedNotes(existing);
      setScoreCorrections({ signature: correctionSignature, hits: correctedHits.filter(hit => hit.instrument !== editVoice || hit.step !== step) });
      return;
    }
    const nearestHit = correctedHits.reduce<PatternHit | null>((closest, hit) => !closest || Math.abs(hit.step - step) < Math.abs(closest.step - step) ? hit : closest, null);
    const defaultFlagCount = previewResult.pattern.subdivision === 4 ? 0 : previewResult.pattern.subdivision <= 12 ? 1 : previewResult.pattern.subdivision <= 32 ? 2 : 3;
    const additions = movedNotes.length
      ? movedNotes.map(hit => ({ ...hit, step, instrument: editVoice }))
      : [{ step, instrument: editVoice, flagCount: nearestHit?.flagCount ?? defaultFlagCount }];
    setScoreCorrections({ signature: correctionSignature, hits: [...correctedHits, ...additions].sort((a, b) => a.step - b.step || a.instrument.localeCompare(b.instrument)) });
    setMovedNotes([]);
  };

  const updateSelectedHit = (changes: Partial<PatternHit>) => {
    if (!selectedHit || !previewResult || disabled) return;
    setScoreCorrections({ signature: correctionSignature, hits: correctedHits.map(hit => hit === selectedHit ? { ...hit, ...changes } : hit) });
  };

  const load = async (file?: File) => {
    if (!file) return;
    setError(""); setPreview(null); setBusy(true); clearScoreCorrections();
    try {
      const parsed = previewMusicXmlImport(await readMusicXmlFile(file), file.name.replace(/\.(mxl|musicxml|xml)$/i, ""));
      setPreview(parsed); setFirstMeasure(1); setLastMeasure(1);
      setMapping(Object.fromEntries(parsed.sources.map(source => [source.id, trainerVoice(source.defaultVoice) ?? "ignore"])));
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not read that MusicXML score."); }
    finally { setBusy(false); if (input.current) input.current.value = ""; }
  };

  const importMeasure = () => {
    if (!previewResult || !correctedPattern || disabled) return;
    onImport({ ...correctedPattern, id: `custom-${crypto.randomUUID()}` });
    setError("");
  };

  return <details className="trainer-musicxml-import">
    <summary>Import MusicXML into Trainer</summary>
    <p>Load .mxl, .musicxml, or .xml, map percussion parts, review the staff, then add the selected passage as a practice groove. The source file stays on this device.</p>
    <input ref={input} className="visually-hidden" type="file" accept=".mxl,.musicxml,.xml,application/xml,text/xml" aria-label="Choose MusicXML for Trainer" onChange={event => void load(event.currentTarget.files?.[0])} />
    <button type="button" className="button-secondary" disabled={disabled || busy} onClick={() => input.current?.click()}>{busy ? "Reading score…" : "Choose MusicXML score"}</button>
    {error && <p role="alert">{error}</p>}
    {preview && <div className="trainer-musicxml-review">
      <h3>{preview.title}</h3>
      <p>{preview.artist} · {preview.measures.length} measures · {preview.notes.length} percussion notes · {preview.sources.length} source instruments</p>
      <div className="trainer-musicxml-range">
        <label>First measure<select value={firstMeasure} disabled={disabled} onChange={event => { const next = Number(event.target.value); clearScoreCorrections(); setFirstMeasure(next); setLastMeasure(next); }}>{preview.measures.map((item, index) => <option key={index + 1} value={index + 1}>Measure {index + 1} · {item.meter} · {item.bpm} BPM</option>)}</select></label>
        <label>Last measure<select value={rangeOptions.includes(lastMeasure) ? lastMeasure : firstMeasure} disabled={disabled} onChange={event => { clearScoreCorrections(); setLastMeasure(Number(event.target.value)); }}>{rangeOptions.map(number => <option key={number} value={number}>Measure {number}</option>)}</select></label>
      </div>
      <fieldset disabled={disabled}>
        <legend>Map MusicXML instruments to Trainer voices</legend>
        <div className="trainer-musicxml-mappings">{preview.sources.map(source => <label key={source.id}><span>{source.label} · {source.count} notes</span><select aria-label={`Map ${source.label} to a Trainer voice`} value={mapping[source.id] ?? "ignore"} onChange={event => { clearScoreCorrections(); setMapping(current => ({ ...current, [source.id]: event.target.value as TrainerVoice | "ignore" })); }}><option value="ignore">Ignore</option>{VOICES.map(voice => <option key={voice} value={voice}>{VOICE_LABEL[voice]}</option>)}</select></label>)}</div>
      </fieldset>
      <div className="trainer-musicxml-score-comparison">
        <section aria-label="Recognized source score preview"><h4>Recognized source</h4>{previewResult?.sourcePattern ? <><TrainerNotationView pattern={previewResult.sourcePattern} /><small>{previewResult.sourceNoteCount} recognized events · {previewResult.sourceIgnoredNoteCount} not mapped from source labels</small></> : <p>Source labels did not identify a supported drum voice. Use the mapping controls and compare the mapped score with the original score.</p>}</section>
        <section aria-label="Mapped Trainer score preview">
          <h4>Practice mapping</h4>
          {correctedPattern ? <>
            <p>Choose a voice, then click a score position to remove or add that voice. Removing a note then clicking an empty position moves the note with its sticking and articulation.</p>
            <label>Voice to correct<select value={editVoice} disabled={disabled} onChange={event => { setMovedNotes([]); setEditVoice(event.target.value as TrainerVoice); }}>{VOICES.map(voice => <option key={voice} value={voice}>{VOICE_LABEL[voice]}</option>)}</select></label>
            <TrainerNotationView pattern={correctedPattern} editor={{ instrument: editVoice, onToggle: toggleCorrectedPosition, isActive: step => correctedHits.some(hit => hit.instrument === editVoice && hit.step === step), isEnabled: () => !disabled, label: step => `${correctedHits.some(hit => hit.instrument === editVoice && hit.step === step) ? "Remove" : "Add"} ${VOICE_LABEL[editVoice]} at count ${step + 1}` }} />
            <fieldset className="trainer-musicxml-note-editor" disabled={disabled || !selectedHit}>
              <legend>Edit {VOICE_LABEL[editVoice]} at count {editStep + 1}</legend>
              <label>Score count<select value={editStep} disabled={disabled} onChange={event => setEditStep(Number(event.target.value))}>{Array.from({ length: Math.ceil(correctedPattern.beats * correctedPattern.subdivision / 4) }, (_, index) => <option key={index} value={index}>Count {index + 1}</option>)}</select></label>
              <label><input type="checkbox" checked={Boolean(selectedHit?.accent)} onChange={event => updateSelectedHit({ accent: event.target.checked })} /> Accent</label>
              <label>Sticking<select value={selectedHit?.sticking ?? ""} onChange={event => updateSelectedHit({ sticking: event.target.value ? event.target.value as "R" | "L" : undefined })}><option value="">Unmarked</option><option value="R">Right hand</option><option value="L">Left hand</option></select></label>
              <label>Articulation<select value={selectedHit?.articulation ?? ""} onChange={event => updateSelectedHit({ articulation: event.target.value ? event.target.value as PatternHit["articulation"] : undefined })}><option value="">Normal</option><option value="flam">Flam</option><option value="drag">Drag</option><option value="buzz">Buzz / roll</option></select></label>
              <label>Written note value<select value={selectedHit?.flagCount ?? ""} onChange={event => updateSelectedHit({ flagCount: event.target.value === "" ? undefined : Number(event.target.value) })}><option value="">Use score value</option><option value={0}>Quarter note</option><option value={1}>Eighth note</option><option value={2}>Sixteenth note</option><option value={3}>Thirty-second note</option><option value={4}>Sixty-fourth note</option></select></label>
              <small>Note value changes the score engraving. The Trainer keeps the hit at its selected count.</small>
              <label>Tuplet ratio<select value={selectedHit?.tuplet ? `${selectedHit.tuplet.actualNotes}:${selectedHit.tuplet.normalNotes}` : ""} onChange={event => { const [actualNotes, normalNotes] = event.target.value.split(":").map(Number); updateSelectedHit({ tuplet: actualNotes && normalNotes ? { actualNotes, normalNotes } : undefined }); }}><option value="">Use score group</option><option value="3:2">3:2</option><option value="5:4">5:4</option><option value="7:4">7:4</option><option value="9:8">9:8</option></select></label>
              <label>MIDI articulation<select value={selectedHit?.midiArticulationTarget ?? ""} onChange={event => updateSelectedHit({ midiArticulationTarget: event.target.value ? event.target.value as PatternHit["midiArticulationTarget"] : undefined })}><option value="">No MIDI target</option><option value="closed-hat">Closed hat</option><option value="open-hat">Open hat</option><option value="pedal-hat">Pedal hat</option><option value="ride">Ride</option><option value="crash">Crash</option><option value="rimshot">Rimshot</option><option value="side-stick">Side-stick</option></select></label>
              {!selectedHit && <small>Click a note in the score or add one at this count to edit its details.</small>}
            </fieldset>
            <small>{correctedHits.length} mapped events · {previewResult?.ignoredNoteCount ?? 0} ignored source events{hasCurrentCorrections ? " · Corrections will be saved with this passage." : ""}</small>
            {hasCurrentCorrections && <button type="button" className="button-secondary" disabled={disabled} onClick={clearScoreCorrections}>Revert score corrections</button>}
          </> : <p>Map at least one note in this measure range to a Trainer voice.</p>}
        </section>
      </div>
      {previewResult && <p>{previewResult.noteCount} mapped note events · {previewResult.ignoredNoteCount} ignored events · measures {previewResult.firstMeasure}–{previewResult.lastMeasure} · {previewResult.pattern.meter} · {previewResult.pattern.subdivision}-step grid</p>}
      {preview.warnings.length > 0 && <details><summary>Source score findings · {preview.warnings.length}</summary><ul>{preview.warnings.map(warning => <li key={warning}>{warning}</li>)}</ul></details>}
      {previewResult?.warnings.length ? <div className="trainer-musicxml-warnings" role="status"><strong>Review before practice</strong><ul>{previewResult.warnings.map(warning => <li key={warning}>{warning}</li>)}</ul></div> : null}
      <p>Import one to eight contiguous measures that share a meter and tempo, up to 32 beats. The source view uses recognized MusicXML drum labels; the practice view shows your chosen mapping. Time signatures, supported note positions, accents, and detected R/L sticking appear in both. Grace notes, ties, ornaments, and unsupported details are called out for source-score review.</p>
      <div className="transport"><button type="button" disabled={disabled || !previewResult} onClick={importMeasure}>Add this passage to Trainer</button><button type="button" className="button-secondary" onClick={() => { setPreview(null); setError(""); clearScoreCorrections(); }}>Close preview</button></div>
    </div>}
  </details>;
}

