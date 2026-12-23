"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useLocalization } from "./LocalizationProvider";
import styles from "./ImprovisationStudio.module.css";
import type { TrainerVoice } from "@/lib/types";

const voices: TrainerVoice[] = ["kick", "snare", "hihat", "tom", "crash"];

export function ImprovisationAcousticInput({ active, disabled, voice, onActiveChange, onVoiceChange, onHit }: {
  active: boolean;
  disabled: boolean;
  voice: TrainerVoice;
  onActiveChange: (active: boolean) => void;
  onVoiceChange: (voice: TrainerVoice) => void;
  onHit: (instrument: TrainerVoice, timestamp: number, velocity: number) => void;
}) {
  const { t } = useLocalization();
  const [threshold, setThreshold] = useState(0.045), [status, setStatus] = useState("");
  const thresholdRef = useRef(threshold), voiceRef = useRef(voice), hitRef = useRef(onHit);
  const stream = useRef<MediaStream | null>(null), context = useRef<AudioContext | null>(null), analyser = useRef<AnalyserNode | null>(null);
  const poll = useRef<ReturnType<typeof setInterval> | null>(null);
  const generation = useRef(0);
  const permissionPending = useRef(false);
  useEffect(() => { thresholdRef.current = threshold; }, [threshold]);
  useEffect(() => { voiceRef.current = voice; }, [voice]);
  useEffect(() => { hitRef.current = onHit; }, [onHit]);

  const stop = useCallback(async (notify = true) => {
    generation.current += 1;
    permissionPending.current = false;
    if (poll.current) clearInterval(poll.current);
    poll.current = null; analyser.current = null;
    stream.current?.getTracks().forEach(track => track.stop()); stream.current = null;
    const audioContext = context.current; context.current = null;
    if (audioContext && audioContext.state !== "closed") await audioContext.close().catch(() => undefined);
    if (notify) onActiveChange(false);
  }, [onActiveChange]);

  const enable = async () => {
    if (!navigator.mediaDevices?.getUserMedia) { setStatus(t("This browser does not provide microphone input. Keyboard, touch, or MIDI remain available.")); return; }
    const request = ++generation.current;
    permissionPending.current = true;
    try {
      const media = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }, video: false });
      if (request !== generation.current) { media.getTracks().forEach(track => track.stop()); return; }
      permissionPending.current = false;
      stream.current = media;
      const audioContext = new AudioContext({ latencyHint: "interactive" });
      context.current = audioContext;
      await audioContext.resume();
      if (request !== generation.current) { media.getTracks().forEach(track => track.stop()); if (audioContext.state !== "closed") await audioContext.close(); return; }
      const input = audioContext.createMediaStreamSource(media), meter = audioContext.createAnalyser();
      meter.fftSize = 1024; meter.smoothingTimeConstant = 0;
      input.connect(meter);
      const samples = new Float32Array(meter.fftSize);
      let previousRms = 0, lastHit = -Infinity;
      analyser.current = meter;
      poll.current = setInterval(() => {
        if (document.hidden || audioContext.state !== "running") return;
        meter.getFloatTimeDomainData(samples);
        let energy = 0;
        for (const sample of samples) energy += sample * sample;
        const rms = Math.sqrt(energy / samples.length), cutoff = thresholdRef.current, now = performance.now();
        if (rms > cutoff && rms - previousRms > cutoff * 0.45 && now - lastHit >= 90) {
          lastHit = now;
          const strength = Math.max(0, Math.min(1, (rms - cutoff) / Math.max(cutoff * 5, 0.02)));
          hitRef.current(voiceRef.current, now, Math.round(28 + strength * 99));
        }
        previousRms = rms * 0.72 + previousRms * 0.28;
      }, 10);
      media.getAudioTracks().forEach(track => track.addEventListener("ended", () => {
        if (request !== generation.current) return;
        void stop(); setStatus(t("Microphone disconnected. Reconnect it before continuing acoustic scoring."));
      }, { once: true }));
      setStatus(t("Microphone ready. Live onset analysis runs on this device; audio is not recorded or saved."));
      onActiveChange(true);
    } catch {
      if (request !== generation.current) return;
      await stop(false);
      setStatus(t("Microphone access failed. Allow microphone access or choose keyboard, touch, or MIDI."));
      onActiveChange(false);
    }
  };

  useEffect(() => {
    if (!active && stream.current) void stop(false);
  }, [active, stop]);
  useEffect(() => {
    const visibility = () => {
      if (!document.hidden) return;
      // Invalidate a pending permission request too, so it cannot start the
      // microphone after the page has already been backgrounded.
      if (stream.current || permissionPending.current) {
        void stop();
        setStatus(t("Microphone input stopped while the page was in the background."));
      }
    };
    document.addEventListener("visibilitychange", visibility);
    return () => { document.removeEventListener("visibilitychange", visibility); void stop(false); };
  }, [stop, t]);

  return <fieldset className={styles.settings} disabled={disabled}>
    <legend>{t("Acoustic microphone scoring")}</legend>
    <p>{t("The microphone detects hit onsets locally. Assign detected hits to one drum voice at a time. Use headphones, a quiet room, and the threshold control to reduce false triggers.")}</p>
    <div className={styles.settings}>
      <label>{t("Microphone voice")}<select value={voice} onChange={event => onVoiceChange(event.target.value as TrainerVoice)}>{voices.map(item => <option key={item} value={item}>{t(item)}</option>)}</select></label>
      <label>{t("Trigger threshold")}<input type="range" min="0.01" max="0.2" step="0.005" value={threshold} onChange={event => setThreshold(Number(event.target.value))} /></label>
    </div>
    {active ? <button type="button" className="button-secondary" onClick={() => { void stop(); setStatus(t("Microphone scoring turned off.")); }}>{t("Turn off microphone scoring")}</button> : <button type="button" className="button-secondary" onClick={() => void enable()}>{t("Enable microphone scoring")}</button>}
    <p role="status" aria-live="polite">{status}</p>
  </fieldset>;
}
