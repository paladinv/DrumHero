"use client";
import { SongTransitionPreview } from "./SongTransitionPreview";
import { SongLibraryNotation } from "./SongLibraryNotation";
import { buildSongTimeline } from "@/lib/song-practice";
import { useState } from "react";
import { setlistEntries, withSetlistEntries, type SetlistEntry } from "@/lib/song-library-next";
import type { DrumSong, Setlist } from "@/lib/song-library";

export function SongSetlistEditor({ plan, songs, onChange }: { plan: Setlist; songs: DrumSong[]; onChange: (plan: Setlist) => void }) {
  const [songId, setSongId] = useState(songs[0]?.id ?? "");
  const selectableSongs = songs.filter(song => !song.archived);
  const selectedSongId = selectableSongs.some(song => song.id === songId) ? songId : selectableSongs[0]?.id ?? "";
  const entries = setlistEntries(plan);
  const update = (id: string, change: Partial<SetlistEntry>) => onChange(withSetlistEntries(plan, entries.map(entry => entry.id === id ? { ...entry, ...change } : entry)));
  const move = (index: number, offset: number) => {
    const next = [...entries], target = index + offset;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    onChange(withSetlistEntries(plan, next));
  };

  return <div className="song-entry-editor">
    {entries.map((entry, index) => {
      const song = songs.find(item => item.id === entry.songId);
      const section = song?.sections.find(item => item.id === entry.sectionId);
      const part = section?.parts.find(item => item.id === entry.partId);
      const bars = song && section && part ? buildSongTimeline(song, { sectionId: section.id, partId: part.id, allowUnclippedPart: true }).bars : [];
      const nextSong = songs.find(item => item.id === entries[index + 1]?.songId);
      return <fieldset key={entry.id}>
        <legend>Entry {index + 1}: {song?.title ?? "Unavailable song"}</legend>
        <div className="song-form-row">
          <label>Entry section<select value={entry.sectionId ?? ""} onChange={event => update(entry.id, { sectionId: event.target.value || undefined, partId: undefined, bar: undefined })}><option value="">Full arrangement</option>{song?.sections.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          {section && <label>Entry part<select value={entry.partId ?? ""} onChange={event => update(entry.id, { partId: event.target.value || undefined, bar: event.target.value ? 0 : undefined })}><option value="">Full section</option>{section.parts.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
          {part && bars.length > 0 && <label>Notation bar<input aria-label={`Notation bar for entry ${index + 1}`} type="number" min={1} max={bars.length} value={Math.min(entry.bar ?? 0, bars.length - 1) + 1} onChange={event => update(entry.id, { bar: Math.max(0, Math.min(bars.length - 1, Math.round(Number(event.target.value) || 1) - 1)) })} /><small>Choose a score bar to rehearse.</small></label>}
          <label>Entry tempo<input type="number" min={40} max={200} value={entry.bpm ?? part?.bpm ?? song?.bpm ?? 80} onChange={event => update(entry.id, { bpm: Math.max(40, Math.min(200, Number(event.target.value) || 80)) })} /></label>
          <label>Entry repetitions<input type="number" min={1} max={20} value={entry.repetitions} onChange={event => update(entry.id, { repetitions: Math.max(1, Math.min(20, Math.round(Number(event.target.value) || 1))) })} /></label>
          <label>Break before song (seconds)<input type="number" min={0} max={3600} value={entry.breakSeconds} onChange={event => update(entry.id, { breakSeconds: Math.max(0, Math.min(3600, Number(event.target.value) || 0)) })} /></label>
          <label>Count-in beats<input type="number" min={0} max={16} value={entry.countInBeats} onChange={event => update(entry.id, { countInBeats: Math.max(0, Math.min(16, Math.round(Number(event.target.value) || 0))) })} /></label>
        </div>
        <label>Transition note<input maxLength={500} value={entry.note} onChange={event => update(entry.id, { note: event.target.value })} /></label>
        {song && section && part && bars.length > 0 && <div className="song-live-chart"><SongLibraryNotation song={song} sectionId={section.id} partId={part.id} activeBar={Math.min(entry.bar ?? 0, bars.length - 1)} reading /></div>}
        <div className="song-actions">
          <button type="button" disabled={entries.length >= 500} onClick={() => onChange(withSetlistEntries(plan, [...entries.slice(0, index + 1), { ...entry, id: crypto.randomUUID() }, ...entries.slice(index + 1)]))}>Duplicate entry {index + 1}</button>
          <button type="button" disabled={index === 0} onClick={() => move(index, -1)}>Move entry {index + 1} up</button>
          <button type="button" disabled={index === entries.length - 1} onClick={() => move(index, 1)}>Move entry {index + 1} down</button>
          <button type="button" onClick={() => onChange(withSetlistEntries(plan, entries.filter(item => item.id !== entry.id)))}>Remove entry {index + 1}</button>
        </div>
        {song && nextSong && <SongTransitionPreview from={song} to={nextSong} entry={entry} next={entries[index + 1]!} />}
      </fieldset>;
    })}
    <label>Song for new entry<select value={selectedSongId} onChange={event => setSongId(event.target.value)}>{selectableSongs.map(song => <option key={song.id} value={song.id}>{song.title}</option>)}</select></label>
    <button type="button" disabled={!selectedSongId || entries.length >= 500} onClick={() => onChange(withSetlistEntries(plan, [...entries, { id: crypto.randomUUID(), songId: selectedSongId, repetitions: 1, breakSeconds: 0, countInBeats: 4, note: "" }]))}>Add setlist entry</button>
  </div>;
}
