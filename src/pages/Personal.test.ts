import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
describe("Chat", () => {
  test("all agents use the same native surface", () => {
    const source = readFileSync(new URL("./Personal.tsx", import.meta.url), "utf8");
    expect(source).toContain("<AgentChat");
    expect(source).not.toContain("ContributionMount");
    expect(source).not.toContain("channel-chat");
  });
  test("uses the shared theme-aware agent icon collection", () => {
    const personal = readFileSync(new URL("./Personal.tsx", import.meta.url), "utf8");
    const wrapper = readFileSync(new URL("../components/AgentMark.tsx", import.meta.url), "utf8");
    expect(wrapper).toContain('from "@apteva/ui-kit"');
    const mark = readFileSync(new URL("../../../ui-kit/src/AgentMark.tsx", import.meta.url), "utf8");
    expect(personal).toContain('import { AgentMark } from "../components/AgentMark"');
    expect(mark).toContain("function AgentMark");
    expect(mark).toContain('stroke="currentColor"');
    expect(mark).toContain('id: "robot"');
    expect(mark).toContain("AGENT_ICON_COLORS");
  });

  test("keeps navigation out of the Personal page", () => {
    const source = readFileSync(new URL("./Personal.tsx", import.meta.url), "utf8");
    expect(source).not.toContain("<aside");
    expect(source).not.toContain("setCurrentProject");
  });
});
