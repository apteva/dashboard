import type { MemoryLevel } from "../../api";
import { MEMORY_LEVELS } from "./memoryLevels";

/** One choice out of the five memory levels, each with what it does and costs. */
export function MemoryLevelPicker({ value, onChange, disabled = false, name = "memory-level", recommended }: {
  /** undefined shows no level selected (an agent still on the older switch). */
  value: MemoryLevel | undefined;
  onChange: (level: MemoryLevel) => void;
  disabled?: boolean;
  name?: string;
  recommended?: MemoryLevel;
}) {
  return (
    <div role="radiogroup" aria-label="Memory level" className="grid gap-2">
      {MEMORY_LEVELS.map((option) => {
        const selected = option.level === value;
        return (
          <label
            key={option.level}
            className={`flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5 transition-colors ${selected ? "border-accent bg-accent/10" : "border-border hover:border-accent/50 hover:bg-bg-hover"} ${disabled ? "cursor-not-allowed opacity-60" : ""}`}
          >
            <input
              type="radio"
              name={name}
              value={option.level}
              checked={selected}
              disabled={disabled}
              onChange={() => onChange(option.level)}
              className="mt-1 accent-accent"
            />
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-text">{option.label}</span>
                {recommended === option.level && <span className="rounded-full border border-accent/40 bg-accent/10 px-1.5 py-0.5 text-[10px] font-semibold text-accent">Recommended</span>}
                {option.experimental && <span className="rounded-full border border-yellow/40 bg-yellow/10 px-1.5 py-0.5 text-[10px] font-semibold text-yellow">Experimental</span>}
              </span>
              <span className="mt-0.5 block text-xs leading-relaxed text-text-muted">{option.summary}</span>
              <span className="mt-0.5 block text-[11px] text-text-dim">{option.cost}</span>
            </span>
          </label>
        );
      })}
    </div>
  );
}
