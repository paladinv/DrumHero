"use client";

import { useMemo, useState } from "react";
import { barDuration, improvisationPhraseSettings, playerPhraseStart, type ImprovisationSettings, type ImprovisationTake } from "@/lib/improvisation";
import { useLocalization } from "./LocalizationProvider";
import styles from "./ImprovisationStudio.module.css";

type Source = { take: ImprovisationTake; phrase: number; key: string; label: string };

export function ImprovisationTakeComp({ takes, disabled, onSave }: { takes: ImprovisationTake[]; disabled: boolean; onSave: (take: ImprovisationTake) => void }) {
  const { t } = useLocalization();
  const available = useMemo(() => takes.filter(take => take.hits.length > 0), [takes]);
  const [referenceId, setReferenceId] = useState(""), [referencePhrase, setReferencePhrase] = useState(0), [sources, setSources] = useState<Record<number, string>>({}), [name, setName] = useState("");
  const reference = available.find(take => take.id === referenceId) ?? available[0];
  const phrase = reference ? Math.min(referencePhrase, reference.phrases - 1) : 0;
  const targetSettings = reference ? improvisationPhraseSettings(reference.settings, phrase) : null;
  const sourceOptions: Source[] = useMemo(() => available.flatMap(take => Array.from({ length: take.phrases }, (_, sourcePhrase) => {
    const settings = improvisationPhraseSettings(take.settings, sourcePhrase);
    if (!targetSettings || settings.meter !== targetSettings.meter || settings.bars !== targetSettings.bars) return [];
    return [{ take, phrase: sourcePhrase, key: `${take.id}:${sourcePhrase}`, label: `${take.name} · ${t("Phrase {phrase}", { phrase: sourcePhrase + 1 })}` }];
  }).flat()), [available, targetSettings, t]);

  const makeComp = () => {
    if (!reference || !targetSettings || !sourceOptions.length) return;
    const settings: ImprovisationSettings = { ...targetSettings, mode: "guided", phrases: 1, openEnded: false, exchangePlan: [], sectionLoop: null, challenge: "none", motifTask: undefined, cyclePrompts: false };
    const duration = barDuration(settings);
    const hits = Array.from({ length: targetSettings.bars }, (_, bar) => {
      const sourceKey = sources[bar] ?? `${reference.id}:${phrase}`;
      const source = sourceOptions.find(option => option.key === sourceKey) ?? sourceOptions.find(option => option.take.id === reference.id && option.phrase === phrase) ?? sourceOptions[0];
      if (!source) return [];
      const sourceSettings = improvisationPhraseSettings(source.take.settings, source.phrase), phraseStart = playerPhraseStart(source.take.settings, source.phrase), sourceBarStart = phraseStart + bar * barDuration(sourceSettings);
      const sourceBarDuration = barDuration(sourceSettings), scale = duration / sourceBarDuration;
      return source.take.hits.filter(hit => hit.atMs >= sourceBarStart && hit.atMs < sourceBarStart + sourceBarDuration).map(hit => ({ ...hit, atMs: bar * duration + (hit.atMs - sourceBarStart) * scale }));
    }).flat().sort((a, b) => a.atMs - b.atMs);
    if (!hits.length) return;
    onSave({ id: crypto.randomUUID(), name: name.trim().slice(0, 80) || `${t("Comp of {name}", { name: reference.name })} · ${phrase + 1}`, createdAt: new Date().toISOString(), settings, phrases: 1, hits });
    setName("");
  };

  return <section className="card" aria-label={t("Take comping") }>
    <h2>{t("Build a take from your best bars")}</h2>
    <p>{t("Choose a reference phrase, then select which saved performance supplies each bar. The new comp is saved as a separate take; source performances stay unchanged.")}</p>
    {!available.length ? <p>{t("Save at least one captured take before building a comp.")}</p> : <>
      <div className={styles.settings}>
        <label>{t("Comp phrase shape")}<select value={reference?.id ?? ""} disabled={disabled} onChange={event => { setReferenceId(event.target.value); setReferencePhrase(0); setSources({}); }}>{available.map(take => <option key={take.id} value={take.id}>{take.name}</option>)}</select></label>
        {reference && <label>{t("Reference phrase")}<select value={phrase} disabled={disabled} onChange={event => { setReferencePhrase(Number(event.target.value)); setSources({}); }}>{Array.from({ length: reference.phrases }, (_, index) => <option key={index} value={index}>{t("Phrase {phrase}", { phrase: index + 1 })}</option>)}</select></label>}
        <label>{t("Comp name")}<input maxLength={80} value={name} disabled={disabled} onChange={event => setName(event.target.value)} placeholder={t("e.g. Best chorus trade")} /></label>
      </div>
      {targetSettings && <ol className={styles.history}>{Array.from({ length: targetSettings.bars }, (_, bar) => <li key={bar}><label>{t("Bar {bar}", { bar: bar + 1 })}<select value={sources[bar] ?? `${reference?.id}:${phrase}`} disabled={disabled || !sourceOptions.length} onChange={event => setSources(current => ({ ...current, [bar]: event.target.value }))}>{sourceOptions.map(option => <option key={option.key} value={option.key}>{option.label}</option>)}</select></label></li>)}</ol>}
      <button type="button" className="button-secondary" disabled={disabled || !sourceOptions.length} onClick={makeComp}>{t("Create and save comp")}</button>
    </>}
  </section>;
}
