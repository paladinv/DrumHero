import { createCustomGrooveId, parseCustomGrooves } from "./custom-grooves";
import type { Groove } from "./types";

export type GroovePack = {
  format: "drum-hero-groove-pack-v1";
  name: string;
  author?: string;
  createdAt: string;
  patterns: Groove[];
};

export function createGroovePack(patterns: Groove[], name: string, author = "") {
  const cleanName = name.trim().slice(0, 60);
  if (!cleanName) throw new Error("Name this groove pack before exporting it.");
  if (!patterns.length) throw new Error("Save at least one groove or fill before exporting a pack.");
  return {
    format: "drum-hero-groove-pack-v1" as const,
    name: cleanName,
    ...(author.trim() ? { author: author.trim().slice(0, 60) } : {}),
    createdAt: new Date().toISOString(),
    patterns: structuredClone(patterns.slice(0, 100))
  };
}

export function parseGroovePack(input: unknown): GroovePack {
  if (!input || typeof input !== "object") throw new Error("That file is not a Drum Hero groove pack.");
  const value = input as Partial<GroovePack>;
  if (value.format !== "drum-hero-groove-pack-v1" || typeof value.name !== "string" || !Array.isArray(value.patterns) || value.patterns.length < 1 || value.patterns.length > 100) {
    throw new Error("That file is not a supported Drum Hero groove pack.");
  }
  const patterns = parseCustomGrooves(JSON.stringify(value.patterns));
  if (patterns.length !== value.patterns.length) throw new Error("The pack contains an invalid or unsupported drum pattern.");
  return {
    format: "drum-hero-groove-pack-v1",
    name: value.name.trim().slice(0, 60) || "Shared grooves",
    ...(typeof value.author === "string" && value.author.trim() ? { author: value.author.trim().slice(0, 60) } : {}),
    createdAt: typeof value.createdAt === "string" && !Number.isNaN(Date.parse(value.createdAt)) ? value.createdAt : new Date(0).toISOString(),
    patterns
  };
}

export function mergeGroovePack(current: Groove[], pack: GroovePack) {
  const merged = [...current], byId = new Map(current.map(pattern => [pattern.id, pattern]));
  let added = 0, identical = 0, renamed = 0;
  for (const pattern of pack.patterns) {
    const existing = byId.get(pattern.id);
    if (existing && JSON.stringify(existing) === JSON.stringify(pattern)) { identical += 1; continue; }
    const copy = structuredClone(pattern);
    if (existing) { copy.id = createCustomGrooveId(); renamed += 1; }
    if (merged.length >= 100) throw new Error("Your custom pattern library holds 100 patterns. Remove a pattern before importing this pack.");
    merged.push(copy); byId.set(copy.id, copy); added += 1;
  }
  return { patterns: merged, added, identical, renamed };
}
