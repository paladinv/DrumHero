"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { trainerVoiceTakeCount, type DrumEffectsSettings, type DrumMixSettings, type TrainerKitPresetId, type TrainerVoiceLevels, type TrainerVoiceSoundOverrides } from "@/lib/audio";
import { TRAINER_VOICES, type TrainerVoice } from "@/lib/types";

export type TrainerSoundProfile = { id: string; name: string; kit: TrainerKitPresetId; voiceLevels: TrainerVoiceLevels; voiceMix: TrainerVoiceSoundOverrides; effects: DrumEffectsSettings };
const PROFILE_LIMIT = 30;

function parseSoundProfiles(raw: string | null): TrainerSoundProfile[] {
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    return value.slice(0, PROFILE_LIMIT).flatMap((candidate): TrainerSoundProfile[] => {
      if (!candidate || typeof candidate !== "object") return [];
      const item = candidate as Partial<TrainerSoundProfile>;
      if (typeof item.id !== "string" || typeof item.name !== "string" || !item.name.trim() || !["studio", "alternate", "custom"].includes(String(item.kit)) || !item.voiceLevels || !item.effects || !item.voiceMix || typeof item.voiceMix !== "object") return [];
      const voiceLevels = { ...item.voiceLevels } as TrainerVoiceLevels;
      if (TRAINER_VOICES.some(voice => !Number.isFinite(voiceLevels[voice]) || voiceLevels[voice] < 0 || voiceLevels[voice] > 100)) return [];
      const effects = item.effects;
      if (![effects.room, effects.compression].every(value => Number.isFinite(value) && value >= 0 && value <= 100) || ![effects.low, effects.high].every(value => Number.isFinite(value) && value >= -12 && value <= 12)) return [];
      const voiceMix: TrainerVoiceSoundOverrides = {};
      for (const voice of TRAINER_VOICES) {
        const sound = item.voiceMix[voice];
        if (!sound) continue;
        if (![sound.sampleIndex, sound.pan, sound.pitch, sound.decay].every(Number.isFinite) || sound.sampleIndex < -1 || sound.sampleIndex >= trainerVoiceTakeCount(voice) || sound.pan < -100 || sound.pan > 100 || sound.pitch < -12 || sound.pitch > 12 || sound.decay < 0.25 || sound.decay > 1) return [];
        voiceMix[voice] = { ...sound };
      }
      return [{ id: item.id, name: item.name.trim().slice(0, 50), kit: item.kit!, voiceLevels, voiceMix, effects: { ...effects } }];
    });
  } catch { return []; }
}

export function TrainerKitSettings({ kit, voiceLevels, mix, effects, customVoices, profileId, disabled, onKitChange, onVoiceLevelChange, onVoiceSoundChange, onEffectsChange, onApplyProfile }: {
  kit: TrainerKitPresetId;
  voiceLevels: TrainerVoiceLevels;
  mix: DrumMixSettings;
  effects: DrumEffectsSettings;
  customVoices: readonly TrainerVoice[];
  profileId: string;
  disabled: boolean;
  onKitChange: (kit: TrainerKitPresetId) => void;
  onVoiceLevelChange: (voice: TrainerVoice, level: number) => void;
  onVoiceSoundChange: (voice: TrainerVoice, sound: { sampleIndex: number; pan: number; pitch: number; decay: number }) => void;
  onEffectsChange: (effects: DrumEffectsSettings) => void;
  onApplyProfile: (profile: TrainerSoundProfile) => void;
}) {
  const storageKey = `drum-hero:trainer-sound-setups:v1:${profileId}`;
  const [profiles, setProfiles] = useState<TrainerSoundProfile[]>([]);
  const [loadedKey, setLoadedKey] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [name, setName] = useState("");
  const [message, setMessage] = useState("");
  const selected = profiles.find(profile => profile.id === selectedId);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try { setProfiles(parseSoundProfiles(localStorage.getItem(storageKey))); }
      catch { setProfiles([]); }
      setSelectedId("");
      setLoadedKey(storageKey);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [storageKey]);

  const persist = (next: TrainerSoundProfile[]) => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(next.slice(0, PROFILE_LIMIT)));
      setProfiles(next.slice(0, PROFILE_LIMIT));
      setMessage("Sound setups saved on this device.");
    } catch { setMessage("This browser could not save the sound setup. Free some local storage and try again."); }
  };
  const currentProfile = (id: string, profileName: string): TrainerSoundProfile => ({
    id, name: profileName, kit, voiceLevels: { ...voiceLevels },
    voiceMix: Object.fromEntries(TRAINER_VOICES.map(voice => [voice, { sampleIndex: mix.sampleIndex[voice], pan: mix.pan[voice], pitch: mix.pitch[voice], decay: mix.decay[voice] }])) as TrainerVoiceSoundOverrides,
    effects: { ...effects },
  });
  const saveNew = () => {
    const safeName = name.trim().slice(0, 50);
    if (!safeName) { setMessage("Name this sound setup before saving it."); return; }
    if (profiles.length >= PROFILE_LIMIT) { setMessage(`Keep up to ${PROFILE_LIMIT} named sound setups. Delete one to save another.`); return; }
    const id = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}`;
    persist([currentProfile(id, safeName), ...profiles]);
    setSelectedId(id);
    setName("");
  };
  const overwrite = () => {
    if (!selected) return;
    persist(profiles.map(profile => profile.id === selected.id ? currentProfile(selected.id, selected.name) : profile));
  };
  const remove = () => {
    if (!selected) return;
    persist(profiles.filter(profile => profile.id !== selected.id));
    setSelectedId("");
    setMessage("Sound setup deleted.");
  };

  return <section className="trainer-kit-settings" aria-label="Trainer playback kit">
    <label>Playback kit<select value={kit} disabled={disabled} onChange={event => onKitChange(event.target.value as TrainerKitPresetId)}>
      <option value="studio">Studio acoustic</option>
      <option value="alternate">Alternate acoustic takes</option>
      <option value="custom" disabled={!customVoices.length}>My imported kit samples</option>
    </select></label>
    <p>{kit === "custom"
      ? `Using custom samples for ${customVoices.join(", ") || "no mapped voices"}; remaining voices use the Studio acoustic kit.`
      : kit === "alternate" ? "Uses alternate recorded acoustic takes for more timbral variety."
        : "Uses the default recorded acoustic drum samples."}</p>
    {!customVoices.length && <small>To use electronic or practice-pad sounds, <Link href="/song-builder">import samples in Song Builder</Link>. Trainer reads local custom kit samples from this browser.</small>}

    <fieldset className="trainer-sound-profile-controls" disabled={disabled || loadedKey !== storageKey}>
      <legend>Named sound setups</legend>
      <label>Save current sound as<input maxLength={50} value={name} onChange={event => setName(event.target.value)} placeholder="e.g. Quiet practice kit" /></label>
      <button type="button" className="button-secondary" disabled={!name.trim() || profiles.length >= PROFILE_LIMIT} onClick={saveNew}>Save new setup</button>
      <label>Saved setup<select value={selectedId} onChange={event => { setSelectedId(event.target.value); setMessage(""); }}><option value="">Choose a setup</option>{profiles.map(profile => <option key={profile.id} value={profile.id}>{profile.name}</option>)}</select></label>
      <div className="transport">
        <button type="button" disabled={!selected} onClick={() => { if (selected) { onApplyProfile(selected); setMessage(`Applied “${selected.name}”.`); } }}>Apply</button>
        <button type="button" className="button-secondary" disabled={!selected} onClick={overwrite}>Update selected</button>
        <button type="button" className="button-secondary" disabled={!selected} onClick={remove}>Delete</button>
      </div>
      {message && <p role="status">{message}</p>}
    </fieldset>

    <details className="trainer-kit-voice-mixer"><summary>Voice levels, takes, and placement</summary>
      <div className="trainer-kit-voice-levels"><strong>Per-voice levels and sample setup</strong>{TRAINER_VOICES.map(voice => {
        const sampleIndex = mix.sampleIndex[voice];
        const voiceSetup = { sampleIndex, pan: mix.pan[voice], pitch: mix.pitch[voice], decay: mix.decay[voice] };
        const set = (key: keyof typeof voiceSetup, value: number) => onVoiceSoundChange(voice, { ...voiceSetup, [key]: value });
        return <fieldset key={voice} className="trainer-kit-voice-row">
          <legend>{voice.replace(/([A-Z])/g, " $1").replace(/^./, letter => letter.toUpperCase())} · {voiceLevels[voice]}%</legend>
          <label>Level<input disabled={disabled} aria-label={`${voice} level`} type="range" min="0" max="100" step="1" value={voiceLevels[voice]} onChange={event => onVoiceLevelChange(voice, Number(event.target.value))} /></label>
          <label>Sample take<select disabled={disabled} aria-label={`${voice} sample take`} value={sampleIndex} onChange={event => set("sampleIndex", Number(event.target.value))}>{sampleIndex === -1 && <option value={-1}>Imported custom sample</option>}{Array.from({ length: trainerVoiceTakeCount(voice) }, (_, index) => <option key={index} value={index}>Take {index + 1}</option>)}</select></label>
          <label>Pan · {mix.pan[voice]}<input disabled={disabled} aria-label={`${voice} pan`} type="range" min="-100" max="100" step="1" value={mix.pan[voice]} onChange={event => set("pan", Number(event.target.value))} /></label>
          <label>Pitch · {mix.pitch[voice]} semitones<input disabled={disabled} aria-label={`${voice} pitch`} type="range" min="-12" max="12" step="1" value={mix.pitch[voice]} onChange={event => set("pitch", Number(event.target.value))} /></label>
          <label>Decay · {Math.round(mix.decay[voice] * 100)}%<input disabled={disabled} aria-label={`${voice} decay`} type="range" min="25" max="100" step="1" value={Math.round(mix.decay[voice] * 100)} onChange={event => set("decay", Number(event.target.value) / 100)} /></label>
        </fieldset>;
      })}</div>
    </details>
    <details><summary>Trainer effects</summary>
      <label>Room · {effects.room}%<input type="range" min="0" max="100" value={effects.room} disabled={disabled} onChange={event => onEffectsChange({ ...effects, room: Number(event.target.value) })} /></label>
      <label>Low tone · {effects.low} dB<input type="range" min="-12" max="12" value={effects.low} disabled={disabled} onChange={event => onEffectsChange({ ...effects, low: Number(event.target.value) })} /></label>
      <label>High tone · {effects.high} dB<input type="range" min="-12" max="12" value={effects.high} disabled={disabled} onChange={event => onEffectsChange({ ...effects, high: Number(event.target.value) })} /></label>
      <label>Compression · {effects.compression}%<input type="range" min="0" max="100" value={effects.compression} disabled={disabled} onChange={event => onEffectsChange({ ...effects, compression: Number(event.target.value) })} /></label>
    </details>
  </section>;
}
