import type { ReactNode, Ref } from "react";
import { AgentInstructionsEditor } from "./AgentInstructionsEditor";

interface Props {
  name: string;
  onName: (name: string) => void;
  instructions: string;
  onInstructions: (value: string) => void;
  children?: ReactNode;
  nameInputRef?: Ref<HTMLInputElement>;
  nameError?: string | null;
  compact?: boolean;
  placeholder?: string;
}

export function AgentDetailsFields({
  name, onName, instructions, onInstructions, nameInputRef, nameError, compact, placeholder, children,
}: Props) {
  return (
    <>
      <div>
        <label htmlFor="agent-name" className="block text-text-muted text-xs mb-1.5">Name <span className="ml-1 text-text-dim">(required)</span></label>
        <input
          id="agent-name"
          ref={nameInputRef}
          required
          aria-invalid={!!nameError}
          aria-describedby={nameError ? "agent-name-error" : undefined}
          type="text"
          value={name}
          onChange={(e) => onName(e.currentTarget.value)}
          aria-label={compact ? "Agent name" : undefined}
          className={`w-full bg-bg-input border rounded-lg px-3 py-2 text-sm text-text focus:outline-none ${nameError ? "border-error ring-1 ring-error focus:border-error" : "border-border focus:border-accent"}`}
          placeholder={compact ? "Manager" : "Support ticket triage"}
          autoComplete="off"
        />
        {nameError && <p id="agent-name-error" role="alert" className="mt-2 text-xs font-medium text-error">{nameError}</p>}
      </div>

      {children}
      <AgentInstructionsEditor
        value={instructions}
        agentName={name}
        onChange={onInstructions}
        compact={compact}
        inputLabel={compact ? "Agent instructions" : undefined}
        placeholder={placeholder}
      />
    </>
  );
}
