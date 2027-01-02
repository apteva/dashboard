import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const source = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("dashboard theme contracts", () => {
  test("defines the subtle surface in every palette and exposes it to Tailwind", () => {
    const css = source("./index.css");
    expect(css.match(/^\s*--bg-subtle:/gm)).toHaveLength(4);
    expect(css).toContain("--color-bg-subtle: var(--bg-subtle);");
  });

  test("defines a theme-aware recurring-work color in every palette", () => {
    const css = source("./index.css");
    expect(css.match(/^\s*--recurring:/gm)).toHaveLength(4);
    expect(css).toContain("--color-recurring: var(--recurring);");
  });

  test("dropdowns use the active palette and native forced-color indicators", () => {
    const css = source("./index.css");
    const rule = css.match(/@media \(forced-colors: none\)\s*\{\s*:where\(select[^{}]+\{([^}]+)\}/)?.[1];
    expect(rule).toContain("var(--text-muted)");
    expect(rule).not.toContain("currentColor");
  });

  test("does not use the undefined danger alias in Settings", () => {
    expect(source("./pages/Settings.tsx")).not.toMatch(/\b(?:text|bg|border)-danger\b/);
  });

  test("lets the chat composer follow the active theme's font and geometry", () => {
    const panel = source("./components/ChatPanel.tsx");
    const composer = panel.slice(panel.indexOf("<textarea"), panel.indexOf("<textarea") + 1500);
    // `font-mono` resolves to --font-mono-fixed, which is deliberately never
    // themed — on the composer it left `clean` typing in JetBrains Mono while
    // the replies above rendered in Inter.
    expect(composer).not.toContain("font-mono");
    // Only sm/md/lg radii are remapped onto the theme; rounded-2xl is
    // Tailwind's stock 1rem and ignores the theme's geometry.
    expect(panel).not.toMatch(/className="flex min-h-\[54px\][^"]*rounded-2xl/);
  });

  test("keeps chat Markdown headings and post-list sections visually separated", () => {
    const css = source("./index.css");
    expect(css).toContain("margin: 1rem 0 0.7rem 0;");
    expect(css).toContain(".chat-md :is(ul, ol) + :is(p, h1, h2, h3, h4) { margin-top: 1rem; }");
  });
});
