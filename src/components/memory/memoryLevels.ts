import type { MemoryBlock, MemoryLevel } from "../../api";

export interface MemoryLevelOption {
  level: MemoryLevel;
  label: string;
  /** What the agent does at this level, in one line. */
  summary: string;
  /** What it costs to run. */
  cost: string;
  experimental?: boolean;
}

/** The five levels, least to most. Each one includes everything before it. */
export const MEMORY_LEVELS: MemoryLevelOption[] = [
  { level: "off", label: "Off", summary: "Remembers nothing between conversations.", cost: "No extra cost" },
  { level: "notes", label: "Notes", summary: "Saves and looks up its own notes when it decides to.", cost: "No extra cost" },
  { level: "notes+flush", label: "Notes + save at compaction", summary: "Also saves lasting facts before a long conversation is shortened.", cost: "One small model call each time, which is rare" },
  { level: "retrieval", label: "Retrieval", summary: "Also stores passages of conversations and finds them later by meaning.", cost: "Embedding calls; needs an embedding provider", experimental: true },
  { level: "learning", label: "Learning", summary: "Also runs a background learner that reviews activity and writes memories.", cost: "A second thread running for this agent" },
];

export const DEFAULT_MEMORY_LEVEL: MemoryLevel = "notes+flush";

export function memoryLevelLabel(level: MemoryLevel | "legacy" | string | undefined, learner = false): string {
  if (!level || level === "legacy") return learner ? "Legacy (learner on)" : "Legacy (learner off)";
  return MEMORY_LEVELS.find((option) => option.level === level)?.label || level;
}

/** Whether a block runs the background learner, the way Core resolves it. */
export function memoryBlockLearner(block: MemoryBlock | null, fallback: boolean): boolean {
  if (!block) return fallback;
  if (block.write?.learner !== undefined) return block.write.learner;
  return block.level === "learning";
}

/** The switches a level turns on, before single overrides. */
export function memoryLevelSwitches(level: MemoryLevel) {
  const at = (from: MemoryLevel) => MEMORY_LEVELS.findIndex((o) => o.level === level) >= MEMORY_LEVELS.findIndex((o) => o.level === from);
  return {
    explicit: at("notes"), search: at("notes"), flush: at("notes+flush"),
    excerpts: at("retrieval"), learner: at("learning"), recall: level !== "off",
  };
}
