import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  contributionKey,
  contributionsFor,
  defaultWidgetRows,
  supportedWidgetRows,
  widgetRowsHeight,
  WIDGET_CANVAS_GRID,
  unavailableContributionKeys,
  defaultWidgetSettings,
  enabledContributionKeys,
  preferredSidebarAppNames,
  reorderWidgetInstances,
  serializeWidgetInstances,
  defaultWidgetSize,
  supportedWidgetSizes,
  widgetInstancesFor,
  widgetSpanClass,
  type ProjectUILayout,
} from "./contributions";
import type { InstalledAppRow } from "./chatComponents";

const installed: InstalledAppRow[] = [
  {
    install_id: 7,
    name: "work-ledger",
    display_name: "Work Ledger",
    version: "1.0.0",
    status: "running",
    ui_components: [
      {
        name: "overview",
        entry: "/ui/Overview.mjs",
        slots: ["dashboard.home"],
        suggested: true,
        supported_sizes: ["half", "full"],
        default_size: "half",
        settings_schema: {
          type: "object",
          properties: {
            show_recent: { type: "boolean", default: true },
          },
        },
      },
      {
        name: "agent-summary",
        entry: "/ui/Agent.mjs",
        slots: ["dashboard.agent_card"],
        suggested: true,
      },
    ],
  },
  {
    install_id: 8,
    name: "disabled-app",
    version: "1.0.0",
    status: "disabled",
    ui_components: [
      {
        name: "overview",
        entry: "/ui/Overview.mjs",
        slots: ["dashboard.home"],
        suggested: true,
      },
    ],
  },
];

describe("generic app contributions", () => {
  test("forwards the contextual agent as the required component instanceId", () => {
    const source = readFileSync(new URL("./contributions.tsx", import.meta.url), "utf8");
    expect(source).toContain("instanceId: agentId");
  });

  test("discovers running app components by slot without app-name special cases", () => {
    const found = contributionsFor(installed, "dashboard.home");
    expect(found.map((item) => item.key)).toEqual([
      contributionKey("work-ledger", "overview"),
    ]);
  });

  test("keeps widgets mounted while a serving app upgrade is pending", () => {
    const upgrading = [{
      ...installed[0],
      status: "pending",
      serving: true,
    }];
    expect(contributionsFor(upgrading, "dashboard.home").map((item) => item.key)).toEqual([
      contributionKey("work-ledger", "overview"),
    ]);
  });

  test("keeps user-managed Home widgets opt-in even when an app suggests them", () => {
    const found = contributionsFor(installed, "dashboard.home");
    expect(enabledContributionKeys(found, "dashboard.home", {})).toEqual([]);
    const selected: ProjectUILayout = {
      slots: { "dashboard.home": ["work-ledger:overview"] },
    };
    expect(enabledContributionKeys(found, "dashboard.home", selected)).toEqual([
      "work-ledger:overview",
    ]);
  });

  test("creates explicit widget instances with manifest size and setting defaults", () => {
    const found = contributionsFor(installed, "dashboard.home");
    const widgets = widgetInstancesFor(found, "dashboard.home", {
      slots: { "dashboard.home": ["work-ledger:overview"] },
    });
    expect(widgets).toHaveLength(1);
    expect(widgets[0].component).toBe("work-ledger:overview");
    expect(widgets[0].size).toBe("half");
    expect(widgets[0].settings).toEqual({ show_recent: true });
    expect(supportedWidgetSizes(found[0].spec)).toEqual(["half", "three-quarter", "full"]);
    expect(defaultWidgetSettings(found[0].spec)).toEqual({ show_recent: true });
  });

  test("offers quarter widths only when declared and keeps half as the default", () => {
    const spec = { name: "tile", entry: "/ui/Tile.mjs", slots: ["dashboard.home"] };
    expect(supportedWidgetSizes({ ...spec, supported_sizes: ["full", "quarter", "half"] })).toEqual(["quarter", "half", "three-quarter", "full"]);
    expect(defaultWidgetSize({ ...spec, supported_sizes: ["quarter", "half", "full"] })).toBe("half");
    expect(defaultWidgetSize({ ...spec, supported_sizes: ["quarter", "full"], default_size: "full" })).toBe("full");
    expect(supportedWidgetSizes({ ...spec, supported_sizes: ["quarter", "full"] })).toEqual(["quarter", "full"]);
    expect(supportedWidgetSizes({ ...spec, supported_sizes: ["wide" as never] })).toEqual(["half"]);
    expect(supportedWidgetSizes({ ...spec, default_width: 2 })).toEqual(["full"]);
    expect(widgetSpanClass("quarter")).toBe("");
    expect(widgetSpanClass("three-quarter")).toBe("md:col-span-2 xl:col-span-3");
    expect(widgetSpanClass("full")).toBe("md:col-span-2 xl:col-span-4");
  });

  test("retains suggested defaults for embedded slots without a layout editor", () => {
    const found = contributionsFor(installed, "dashboard.agent_card");
    expect(enabledContributionKeys(found, "dashboard.agent_card", {})).toEqual([
      "work-ledger:agent-summary",
    ]);
  });

  test("preserves explicit order, duplicate instances, sizes, and settings", () => {
    const found = contributionsFor(installed, "dashboard.home");
    const widgets = widgetInstancesFor(found, "dashboard.home", {
      slots: {
        "dashboard.home": [
          {
            id: "second",
            component: "work-ledger:overview",
            size: "full",
            settings: { show_recent: false },
          },
          {
            id: "first",
            component: "work-ledger:overview",
            size: "half",
          },
        ],
      },
    });
    expect(widgets.map((widget) => widget.id)).toEqual(["second", "first"]);
    expect(widgets.map((widget) => widget.size)).toEqual(["full", "half"]);
    expect(widgets[0].settings).toEqual({ show_recent: false });
    expect(widgets[1].settings).toEqual({ show_recent: true });
  });

  test("reads legacy string layouts without changing their order", () => {
    const found = contributionsFor(installed, "dashboard.home");
    const widgets = widgetInstancesFor(found, "dashboard.home", {
      slots: { "dashboard.home": ["work-ledger:overview"] },
    });
    expect(widgets.map((widget) => widget.component)).toEqual([
      "work-ledger:overview",
    ]);
    expect(widgets[0].id).toStartWith("legacy:");
  });

  test("reorders instances and strips runtime contribution metadata before persistence", () => {
    const found = contributionsFor(installed, "dashboard.home");
    const resolved = widgetInstancesFor(found, "dashboard.home", {
      slots: {
        "dashboard.home": [
          { id: "a", component: "work-ledger:overview", size: "half" },
          { id: "b", component: "work-ledger:overview", size: "full" },
        ],
      },
    });
    expect(reorderWidgetInstances(resolved, "b", "a").map((item) => item.id)).toEqual([
      "b",
      "a",
    ]);
    expect(serializeWidgetInstances(resolved)).toEqual([
      {
        id: "a",
        component: "work-ledger:overview",
        size: "half",
        settings: { show_recent: true },
      },
      {
        id: "b",
        component: "work-ledger:overview",
        size: "full",
        settings: { show_recent: true },
      },
    ]);
  });

  test("uses generic panel metadata for preferred sidebar apps", () => {
    const apps = [
      { name: "work-ledger", suggested: true },
      { name: "billing", suggested: false },
    ];
    expect(preferredSidebarAppNames(apps, {})).toEqual(["work-ledger"]);
    expect(preferredSidebarAppNames(apps, { sidebar: ["billing"] })).toEqual([
      "billing",
    ]);
  });

});

describe("unavailableContributionKeys", () => {
  const component = { name: "tile", entry: "/ui/Tile.mjs", slots: ["dashboard.home"] };
  const row = (name: string, status: string, serving = false) => ({
    install_id: 1, name, display_name: name, version: "1.0.0", status, serving, ui_components: [component],
  });

  test("lists widgets of installed apps that are not serving, and only those", () => {
    const apps = [row("up", "running"), row("down", "error"), row("upgrading", "pending", true), row("off", "disabled")];
    expect([...unavailableContributionKeys(apps as never, "dashboard.home")].sort()).toEqual(["down:tile", "off:tile"]);
    expect(contributionsFor(apps as never, "dashboard.home").map((item) => item.key).sort()).toEqual(["up:tile", "upgrading:tile"]);
  });

  test("ignores other slots", () => {
    expect(unavailableContributionKeys([row("down", "error")] as never, "dashboard.agent_detail").size).toBe(0);
  });
});

describe("widget heights", () => {
  const spec = (extra: Record<string, unknown>) => ({ name: "tile", entry: "/ui/Tile.mjs", slots: ["dashboard.home"], ...extra }) as never;

  test("a manifest without heights allows every height and starts at fit-content", () => {
    expect(supportedWidgetRows(spec({}))).toEqual([1, 2, 3]);
    expect(defaultWidgetRows(spec({}))).toBeUndefined();
  });

  test("declared heights are kept in order and bad values are ignored", () => {
    expect(supportedWidgetRows(spec({ supported_rows: [2, 1, 7, "x"] }))).toEqual([1, 2]);
    expect(defaultWidgetRows(spec({ supported_rows: [1, 2], default_rows: 2 }))).toBe(2);
    expect(defaultWidgetRows(spec({ supported_rows: [1, 2], default_rows: 3 }))).toBeUndefined();
  });

  test("row heights include the gaps between rows, and the grid packs densely", () => {
    expect([1, 2, 3].map((rows) => widgetRowsHeight(rows as 1 | 2 | 3))).toEqual([160, 336, 512]);
    expect(WIDGET_CANVAS_GRID).toContain("grid-flow-row-dense");
  });

  test("a saved height is serialized, and absent when not set", () => {
    const stored = serializeWidgetInstances([
      { id: "a", component: "x:y", size: "half", rows: 2 },
      { id: "b", component: "x:y", size: "half" },
    ]);
    expect(stored[0]).toMatchObject({ rows: 2 });
    expect("rows" in stored[1]!).toBe(false);
  });
});
