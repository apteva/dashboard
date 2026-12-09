import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { core, instances, type AgentMemorySettings as Settings, type MemoryBlock } from "../../api";
import { AgentMemorySettings } from "./AgentMemorySettings";
import { MemoryLevelPicker } from "./MemoryLevelPicker";
import { memoryBlockLearner, memoryLevelLabel, memoryLevelSwitches, MEMORY_LEVELS } from "./memoryLevels";

const original = { get: instances.memorySettings.get, set: instances.memorySettings.set, status: core.status };
let saved: Settings;
let sets: Array<{ memory: MemoryBlock | null; restart: boolean }>;

beforeEach(() => {
  saved = { memory: null, level: "legacy", learner: true, supported: true, running: true, default: "notes+flush" };
  sets = [];
  instances.memorySettings.get = mock(async () => saved);
  instances.memorySettings.set = mock(async (_id: number, memory: MemoryBlock | null, restart = false) => {
    sets.push({ memory, restart });
    saved = { ...saved, memory, level: memory?.level || "legacy", learner: memoryBlockLearner(memory, saved.learner), restarted: restart };
    return saved;
  });
  core.status = mock(async () => ({
    memory: {
      level: saved.level, write: { explicit: true, flush: true, excerpts: false, learner: saved.learner },
      read: { recall: true, search: true }, scope: "thread", retrieval: "lexical only",
      records: { agent: 3, flush: 1 }, learner_running: saved.learner,
      notices: ["excerpts are on but no embedding backend is available, so no excerpts are stored"],
    },
  })) as unknown as typeof core.status;
});
afterEach(() => {
  cleanup();
  instances.memorySettings.get = original.get;
  instances.memorySettings.set = original.set;
  core.status = original.status;
});

describe("memory level helpers", () => {
  test("each level includes the ones before it", () => {
    expect(memoryLevelSwitches("off")).toEqual({ explicit: false, search: false, flush: false, excerpts: false, learner: false, recall: false });
    expect(memoryLevelSwitches("notes+flush")).toEqual({ explicit: true, search: true, flush: true, excerpts: false, learner: false, recall: true });
    expect(memoryLevelSwitches("learning").learner).toBe(true);
    expect(MEMORY_LEVELS.map((option) => option.level)).toEqual(["off", "notes", "notes+flush", "retrieval", "learning"]);
  });

  test("the learner follows the level unless the block overrides it", () => {
    expect(memoryBlockLearner({ level: "learning" }, false)).toBe(true);
    expect(memoryBlockLearner({ level: "notes" }, true)).toBe(false);
    expect(memoryBlockLearner({ level: "notes", write: { learner: true } }, false)).toBe(true);
    expect(memoryBlockLearner(null, true)).toBe(true);
    expect(memoryLevelLabel("legacy", true)).toBe("Legacy (learner on)");
    expect(memoryLevelLabel("notes+flush")).toBe("Notes + save at compaction");
  });
});

describe("MemoryLevelPicker", () => {
  test("offers the five levels with what each costs and marks the recommended one", () => {
    const onChange = mock(() => undefined);
    render(<MemoryLevelPicker value="notes+flush" onChange={onChange} recommended="notes+flush" />);
    expect(screen.getAllByRole("radio")).toHaveLength(5);
    expect((screen.getByRole("radio", { name: /Notes \+ save at compaction/ }) as HTMLInputElement).checked).toBe(true);
    expect(screen.getByText("Recommended")).toBeTruthy();
    expect(screen.getByText("Experimental")).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: /^Notes\b(?! \+)/ }));
    expect(onChange).toHaveBeenCalledWith("notes");
  });
});

describe("AgentMemorySettings", () => {
  test("shows nothing on a Core without memory levels", async () => {
    saved = { ...saved, supported: false };
    const onLearnerChange = mock(() => undefined);
    const { container } = render(<AgentMemorySettings instanceId={7} running onLearnerChange={onLearnerChange} />);
    await waitFor(() => expect(onLearnerChange).toHaveBeenCalledWith({ supported: false, learner: true }));
    expect(container.textContent).toBe("");
  });

  test("an agent on the older switch shows as legacy, with counts and warnings from Core", async () => {
    render(<AgentMemorySettings instanceId={7} running />);
    expect(await screen.findByText("Memory: Legacy (learner on)")).toBeTruthy();
    expect(screen.getByText(/4 memories · found by word matching/)).toBeTruthy();
    expect(screen.getByText("3 by the agent · 1 at compaction")).toBeTruthy();
    expect(screen.getByText(/no embedding backend is available/)).toBeTruthy();
  });

  test("a change that stops the learner on a running agent asks for a restart first", async () => {
    render(<AgentMemorySettings instanceId={7} running />);
    fireEvent.click(await screen.findByRole("button", { name: "Choose a level" }));
    fireEvent.click(screen.getByRole("radio", { name: /Notes \+ save at compaction/ }));
    expect(await screen.findByRole("alertdialog", { name: "Restart needed" })).toBeTruthy();
    expect(sets).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Save and restart" }));
    await waitFor(() => expect(sets).toEqual([{ memory: { level: "notes+flush" }, restart: true }]));
    expect(await screen.findByText("Memory: Notes + save at compaction")).toBeTruthy();
  });

  test("a change that leaves the learner alone is saved at once, and keeps the scope", async () => {
    saved = { ...saved, memory: { level: "notes", scope: "agent" }, level: "notes", learner: false };
    render(<AgentMemorySettings instanceId={7} running />);
    fireEvent.click(await screen.findByRole("button", { name: "Change" }));
    fireEvent.click(screen.getByRole("radio", { name: /^Off/ }));
    await waitFor(() => expect(sets).toEqual([{ memory: { level: "off", scope: "agent" }, restart: false }]));
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  test("retrieval without an embedding provider warns that nothing is stored", async () => {
    saved = { ...saved, memory: { level: "retrieval" }, level: "retrieval", learner: false };
    render(<AgentMemorySettings instanceId={7} running />);
    fireEvent.click(await screen.findByRole("button", { name: "Change" }));
    expect(screen.getByText(/No embedding provider is available/)).toBeTruthy();
  });
});
