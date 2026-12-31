import { useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import type { Interaction } from "../api";
import { button, card } from "../pages/settings/SystemFields";
import { tr } from "../pages/settings/systemText";

type Field = {
  key: string;
  label: string;
  type: "email" | "text" | "textarea";
  required?: boolean;
  maxLength?: number;
  value?: string;
};
export type Card = {
  component?: string;
  type: "proposal" | "confirmation" | "form" | "alert" | "report" | "resource";
  title: string;
  severity?: "info" | "warn" | "error";
  fields?: Field[];
  actions?: { id: string; label: string }[];
};

// Only render declarative fields. Old arbitrary result data must still work
// as ordinary messages. Approval controls come exclusively from OwnerRequest.
export function messageCard(x: Interaction): Card | undefined {
  const c = x.data?.card as Card | undefined;
  if (!c || x.approval || typeof c.title !== "string" || !c.title) return;
  if (c.severity != null && (c.type !== "alert" || !["info", "warn", "error"].includes(c.severity))) return;
  if (
    c.fields &&
    (!Array.isArray(c.fields) ||
      c.fields.length > 12 ||
      !c.fields.every(
        (f) =>
          f &&
          typeof f.key === "string" &&
          typeof f.label === "string" &&
          ["text", "email", "textarea"].includes(f.type) &&
          (f.value == null || typeof f.value === "string"),
      ))
  )
    return;
  if (x.action === "request" || (c.type === "proposal" && x.action==="reply" && x.from==="helper:"+x.sender_id && x.outcome!=="failed")) {
    if (
      !["proposal", "form", "confirmation"].includes(c.type) ||
      !Array.isArray(c.actions) ||
      !c.actions.length ||
      c.actions.length > 8 ||
      !c.actions.every((a) => a && typeof a.id === "string" && typeof a.label === "string")
    )
      return;
  } else if (!["alert", "report", "resource"].includes(c.type) || c.actions?.length) return;
  return c;
}

// Shared by Chat, the Inbox page, widget and bell. Older alerts omit severity.
export function alertPresentation(spec?: Card) {
  if (spec?.type !== "alert") return;
  switch (spec.severity) {
    case "error": return { severity: "error", short: tr("Error"), label: tr("Alert · Error"), tone: "text-error", priority: 2 };
    case "warn": return { severity: "warn", short: tr("Warning"), label: tr("Alert · Warning"), tone: "text-warn", priority: 3 };
    default: return { severity: "info", short: tr("Info"), label: tr("Alert · Info"), tone: "text-info", priority: 4 };
  }
}

export function CardSummary({ note, inInbox = false }: { note: Interaction; inInbox?: boolean }) {
  const spec = messageCard(note);
  if (!spec || spec.type==="proposal" || note.action === "request") return null;
  if (inInbox && !spec.fields?.length) return null;
  const alert = alertPresentation(spec);
  return (
    <section className={card}>
      {!inInbox && <>
        {alert && <span className={"text-xs font-semibold " + alert.tone}>{alert.label}</span>}
        {spec.type === "report" && <span className="text-xs font-semibold text-text-muted">{tr("Report")}</span>}
        <h3 className="font-semibold text-sm">{spec.title}</h3>
      </>}
      {spec.fields?.map((f) => (
        <div key={f.key} className="break-words text-sm">
          <span className="block text-xs text-text-muted">{f.label}</span>
          <span className="whitespace-pre-wrap">{f.value}</span>
        </div>
      ))}
    </section>
  );
}

type Values = Record<string, string>;
export function CardForm({
  spec,
  initial,
  busy,
  onAction,
  onDismiss,
  compact = false,
}: {
  spec: Card;
  initial?: Values;
  busy: boolean;
  compact?: boolean;
  onAction: (id: string, values: Values) => void;
  onDismiss?: (values: Values) => void;
}) {
  const [values, set] = useState<Values>(
    () => initial ?? Object.fromEntries((spec.fields ?? []).map((f) => [f.key, f.value ?? ""])),
  );
  const [expanded, expand] = useState(!compact);
  const field = "mt-1 block w-full rounded-lg border border-border bg-bg-input px-3 py-2 text-sm focus:border-accent";
  const missing = spec.fields?.some((f) => f.required && !values[f.key]?.trim());
  return (
    <fieldset disabled={busy} className="min-w-0 space-y-3 text-sm">
      <button
        type="button"
        className="flex w-full items-center justify-between gap-2 text-left font-semibold"
        aria-expanded={expanded}
        onClick={() => expand(!expanded)}
      >
        {spec.title}
        {expanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
      </button>
      {expanded && (
        <>
          {spec.fields?.map((f) => {
            const props = {
              className: field,
              maxLength: f.maxLength ?? 8000,
              value: values[f.key] ?? "",
              required: f.required,
              onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
                set({ ...values, [f.key]: e.target.value }),
            };
            return (
              <label className="block" key={f.key}>
                {f.label}
                {f.type === "textarea" ? <textarea {...props} rows={4} /> : <input {...props} type={f.type} />}
              </label>
            );
          })}
          <div className="flex flex-wrap items-center gap-2">
            {spec.actions?.map((a, i) => (
              <button
                type="button"
                key={a.id}
                className={
                  i === 0 ? "rounded-xl bg-accent px-4 py-2 font-semibold text-bg disabled:opacity-50" : button
                }
                disabled={a.id !== "decline" && missing}
                onClick={() => onAction(a.id, a.id === "decline" ? {} : values)}
              >
                {a.label}
              </button>
            ))}
            {onDismiss && (
              <button
                type="button"
                className="rounded-lg px-3 py-2 text-text-muted hover:bg-bg-hover hover:text-text"
                onClick={() => onDismiss(values)}
              >
                {tr("Dismiss")}
              </button>
            )}
          </div>
        </>
      )}
    </fieldset>
  );
}
