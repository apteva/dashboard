import { Bot, ChevronDown, ChevronRight, type LucideIcon } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
export const field =
  "block mt-1 text-sm text-text rounded-lg w-full min-w-0 px-3 py-2 border border-border bg-bg-input focus:border-accent focus:outline-none";
export const button =
  "text-xs font-medium rounded-lg border border-border bg-bg-card px-3 py-2 hover:bg-bg-hover disabled:opacity-50";
export const card = "min-w-0 border border-border rounded-lg p-4 bg-bg-card space-y-4";
export const grid = "grid gap-3 sm:grid-cols-2 lg:grid-cols-3 items-end";
export const muted = "text-text-muted text-xs";

export function LLMNotice() {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-text-muted">
      <Bot size={14} aria-hidden="true" />
      Uses an LLM
    </span>
  );
}

export function Field({
  label,
  value,
  onChange,
  options,
  labels,
  placeholder,
  multi = false,
}: {
  label: string;
  value?: string;
  onChange: (s: string) => void;
  options?: readonly string[];
  labels?: Record<string, string>;
  placeholder?: string;
  multi?: boolean;
}) {
  const props = { className: field, "aria-label": label, value: value ?? "" };
  return (
    <label className={muted + " block min-w-0"}>
      {label}
      {options ? (
        <span className="relative block mt-1">
          <select
            {...props}
            className={field + " mt-0 truncate pr-9"}
            style={{ backgroundImage: "none" }}
            onChange={(e) => onChange(e.target.value)}
          >
            {(!value || placeholder) && <option value="">{placeholder || "Select…"}</option>}
            {value && !options.includes(value) && <option>{value}</option>}
            {options.map((x) => (
              <option key={x} value={x}>
                {labels?.[x] ?? x.replaceAll("_", " ")}
              </option>
            ))}
          </select>
          <ChevronDown
            aria-hidden="true"
            size={16}
            className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-text-muted"
          />
        </span>
      ) : multi ? (
        <textarea {...props} rows={3} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <input {...props} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
      )}
    </label>
  );
}
export function Amount({
  label,
  value,
  update,
  min = 0,
  max,
  step = 1,
  placeholder,
}: {
  label: string;
  value?: number;
  update: (v: number | undefined) => void;
  min?: number;
  max?: number;
  step?: number;
  placeholder?: string;
}) {
  return (
    <label className={muted + " block min-w-0"}>
      {label}
      <input
        type="number"
        aria-label={label}
        className={field}
        min={min}
        max={max}
        step={step}
        placeholder={placeholder}
        value={value ?? ""}
        onChange={(e) => update(e.target.value === "" ? undefined : e.target.valueAsNumber)}
      />
    </label>
  );
}
export function Choices({
  label,
  options,
  values = [],
  labels,
  update,
}: {
  label: string;
  options: string[];
  labels?: Record<string, string>;
  values?: string[];
  update: (items: string[]) => void;
}) {
  return (
    <fieldset className="min-w-0">
      <legend className={muted + " mb-2"}>{label}</legend>
      <div className="flex flex-wrap gap-2">
        {options.length === 0 && <span className={muted}>None available</span>}
        {options.map((key) => (
          <label
            key={key}
            className={
              "inline-flex gap-2 rounded-lg border px-2 py-1.5 items-center text-xs cursor-pointer " +
              (values.includes(key) ? "border-accent text-accent" : "border-border hover:bg-bg-hover")
            }
          >
            <input
              type="checkbox"
              className="accent-accent"
              aria-label={label + " · " + key}
              checked={values.includes(key)}
              onChange={(e) => update(e.target.checked ? [...values, key] : values.filter((v) => v !== key))}
            />
            {labels?.[key] ?? key.replaceAll("_", " ")}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
export function availableKey(name: string, used: string[], fallback: string) {
  const slug = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 84);
  const base = validKey(slug) ? slug : fallback;
  let id = base;
  for (let n = 2; used.includes(id); n++) id = base + "_" + n;
  return id;
}

export function AddKey({
  label,
  existing,
  add,
  exact = false,
  suggestions,
  load,
}: {
  label: string;
  existing: string[];
  add: (key: string) => void;
  exact?: boolean;
  suggestions?: string[];
  load?: () => void;
}) {
  const list = useId();
  const [name, set] = useState("");
  const key = !name.trim() || exact ? name.trim() : availableKey(name, existing, label.toLowerCase());
  const invalid = !!key && (!validKey(key) || existing.includes(key));
  return (
    <div>
      <div className="flex gap-2 items-end">
        <div className="min-w-0 flex-1">
          {suggestions ? (
            <label className={muted + " block"}>
              {label} key
              <input
                aria-label={label + " key"}
                className={field}
                list={list}
                onFocus={load}
                value={name}
                onChange={(e) => set(e.target.value)}
              />
              <datalist id={list}>
                {suggestions
                  .filter((v) => !existing.includes(v))
                  .map((v) => (
                    <option key={v} value={v} />
                  ))}
              </datalist>
            </label>
          ) : (
            <Field label={label + (exact ? " key" : " name")} value={name} onChange={set} />
          )}
        </div>
        <button
          className={button + " shrink-0 min-h-10"}
          disabled={!key || invalid}
          onClick={() => {
            add(key);
            set("");
          }}
        >
          Add {label.toLowerCase()}
        </button>
      </div>
      {invalid && (
        <p role="alert" className="text-xs text-red">
          Choose a unique lowercase key starting with a letter.
        </p>
      )}
    </div>
  );
}
export const validKey = (key: string) =>
  /^[a-z][a-z0-9_-]{0,95}$/.test(key) && key !== "constructor" && key !== "prototype";
export function Section({
  title,
  icon: Icon,
  description,
  initiallyOpen,
  children,
}: {
  title: string;
  icon?: LucideIcon;
  description?: string;
  initiallyOpen?: boolean;
  children: ReactNode;
}) {
  return (
    <details
      open={initiallyOpen}
      className="group/section min-w-0 rounded-lg border border-border bg-bg-card"
    >
      <summary className="flex list-none cursor-pointer items-center gap-3 rounded-lg px-4 py-4 text-left transition-colors hover:bg-bg-hover focus-visible:outline-2 focus-visible:outline-accent sm:px-5 [&::-webkit-details-marker]:hidden">
        {Icon && (
          <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-border bg-bg text-accent">
            <Icon size={18} aria-hidden="true" />
          </span>
        )}
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-text">{title}</span>
          {description && (
            <span className="mt-0.5 block break-words text-xs leading-relaxed text-text-muted">
              {description}
            </span>
          )}
        </span>
        <ChevronRight
          size={18}
          aria-hidden="true"
          className="shrink-0 text-text-muted transition-transform group-open/section:rotate-90 motion-reduce:transition-none"
        />
      </summary>
      <div className="min-w-0 space-y-4 border-t border-border p-4 sm:p-5">{children}</div>
    </details>
  );
}
export function omitKey<T>(map: Record<string, T> | undefined, key: string) {
  const copy = { ...map };
  delete copy[key];
  return copy;
}
