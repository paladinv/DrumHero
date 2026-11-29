"use client";

import { useState } from "react";
import { trainerPerformanceMidi } from "@/lib/trainer-midi";
import type { TrainerRound } from "@/lib/trainer";

export function TrainerPerformanceMidiExport({ round }: { round: TrainerRound }) {
  const [message, setMessage] = useState("");
  const canExport = Boolean(round.hits?.some(hit => Number.isFinite(hit.atMs)));
  const exportTake = () => {
    try {
      const blob = trainerPerformanceMidi(round);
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
  return <div className="trainer-performance-midi-export">
    <button type="button" className="button-secondary" disabled={!canExport} onClick={exportTake}>Export played take as MIDI</button>
    <small>Exports timestamped strikes from this round; missed target notes are not added.</small>
    {message && <p role="status">{message}</p>}
  </div>;
}
