"use client";

import { useState } from "react";
import { trainerPerformanceGroove, trainerPerformanceMidi } from "@/lib/trainer-midi";
import type { TrainerRound } from "@/lib/trainer";
import type { PracticePattern, Groove } from "@/lib/types";

export function TrainerPerformanceMidiExport({ round, pattern, onSaveGroove }: { round: TrainerRound; pattern?: PracticePattern; onSaveGroove?: (groove: Groove) => boolean }) {
  const [message, setMessage] = useState("");
  const [pass, setPass] = useState(1);
  const passCount = Math.max(1, Math.min(64, round.repetitions ?? 1));
  const canExport = Boolean(round.hits?.some(hit => Number.isFinite(hit.atMs)));
  const exportTake = () => {
    try {
      const blob = trainerPerformanceMidi(round, pattern);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${round.patternName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "trainer"}-played-take.mid`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setMessage("The played strikes were exported as a MIDI take.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "This performance could not be exported.");
    }
  };
  const savePassAsGroove = () => {
    if (!pattern || !onSaveGroove) return;
    try {
      const groove = trainerPerformanceGroove(round, pattern, pass);
      setMessage(onSaveGroove(groove) ? groove.name + " was saved to the Trainer groove library. Open the notation editor to refine it." : "The groove library is full. Remove a saved groove before adding this take.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "This pass could not be saved as a groove.");
    }
  };
  return <div className="trainer-performance-midi-export">
    <button type="button" className="button-secondary" disabled={!canExport} onClick={exportTake}>Export played take as MIDI</button>
    <small>Exports timestamped strikes from this round; missed target notes are not added.</small>
    {pattern && onSaveGroove && <>
      <label>Pass to save as a groove<select value={Math.min(passCount, pass)} onChange={event => setPass(Number(event.target.value))}>{Array.from({ length: passCount }, (_, index) => <option key={index + 1} value={index + 1}>Pass {index + 1}</option>)}</select></label>
      <button type="button" className="button-secondary" disabled={!canExport} onClick={savePassAsGroove}>Save pass as editable groove</button>
      <small>The performed hits are quantized to the source score grid. Missed notes are left out.</small>
    </>}
    {message && <p role="status">{message}</p>}
  </div>;
}
