import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { sharedWidgetLayout, WidgetCanvas, type WidgetDefinition } from "./WidgetCanvas";

import { auth } from "../../api";
const originalPatch=auth.patchUILayoutSurface;
let revision=0;
beforeEach(()=>{auth.patchUILayoutSurface=mock(async(project,surface,value)=>({value,revision:++revision,ui_layout:{projects:{[project]:{slots:{[surface]:value}}}}}));});
afterEach(()=>{cleanup();auth.patchUILayoutSurface=originalPatch});

const definitions: WidgetDefinition[] = [{
  key: "native:test",
  label: "Test widget",
  supportedSizes: ["half", "three-quarter", "full"],
  defaultSize: "half",
  render: () => <section data-testid="widget-content">Widget content</section>,
}];

describe("WidgetCanvas editing", () => {
  async function renderConfigured(editing = true, onEditingChange = () => undefined) {
    const view = render(
      <WidgetCanvas
        projectId="default"
        slot="dashboard.home"
        definitions={definitions}
        editing={false}
        onEditingChange={onEditingChange}
        galleryRequest={1}
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Add Test widget" }));
    await screen.findByTestId("widget-content");
    view.rerender(
      <WidgetCanvas
        projectId="default"
        slot="dashboard.home"
        definitions={definitions}
        editing={editing}
        onEditingChange={onEditingChange}
        galleryRequest={1}
      />,
    );
    return view;
  }

  test("keeps a missing Home layout blank while retaining gallery definitions", async () => {
    const onVisibleComponentsChange = mock(() => undefined);
    const { container } = render(
      <WidgetCanvas
        projectId="default"
        slot="dashboard.home"
        definitions={definitions}
        editing={false}
        onEditingChange={() => undefined}
        onVisibleComponentsChange={onVisibleComponentsChange}
        galleryRequest={1}
      />,
    );

    expect(container.querySelector("[data-widget-canvas]")).toBeNull();
    expect(screen.queryByText("Add your first widget")).toBeNull();
    expect(await screen.findByRole("button", {name:/Apteva.*Built-in widgets/})).toBeTruthy();
    expect(screen.getByText("Test widget")).toBeTruthy();
    await waitFor(() => expect(onVisibleComponentsChange).toHaveBeenCalledWith([]));
  });

  test("keeps a static grid placeholder while app widget definitions load", () => {
    const onVisibleComponentsChange = mock(() => undefined);
    const { container } = render(
      <WidgetCanvas
        projectId="default"
        slot="dashboard.home"
        definitions={definitions}
        definitionsReady={false}
        editing={false}
        onEditingChange={() => undefined}
        onVisibleComponentsChange={onVisibleComponentsChange}
      />,
    );

    expect(screen.getByLabelText("Loading dashboard widgets")).toBeTruthy();
    expect(container.querySelectorAll("[data-widget-canvas] > div")).toHaveLength(2);
    expect(onVisibleComponentsChange).not.toHaveBeenCalled();
  });

  test("keeps editor controls in normal document flow and limits dragging to the handle", async () => {
    const { container } = await renderConfigured();

    const frame = container.querySelector('[data-widget-id^="native:test:"]');
    const controls = container.querySelector("[data-widget-editor-controls]");
    const content = screen.getByTestId("widget-content");
    const dragHandle = screen.getByRole("button", { name: "Drag Test widget to reorder" });

    expect(frame?.className).toContain("border-dashed");
    expect(frame?.className).not.toContain("outline");
    expect(frame?.hasAttribute("draggable")).toBe(false);
    expect(dragHandle.getAttribute("draggable")).toBe("true");
    expect(controls).toBeTruthy();
    expect(controls?.className).not.toContain("absolute");
    expect(controls!.compareDocumentPosition(content) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole("button", { name: "Half width" }).getAttribute("aria-pressed")).toBe("true");
  });

  test("resizes a widget to three quarters of the canvas", async () => {
    const { container } = await renderConfigured();
    expect(screen.queryByRole("button", { name: "Quarter width" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Three-quarter width" }));

    await waitFor(() => expect(screen.getByRole("button", { name: "Three-quarter width" }).getAttribute("aria-pressed")).toBe("true"));
    const frame = container.querySelector('[data-widget-id^="native:test:"]');
    expect(frame?.className).toContain("xl:col-span-3");
    expect(container.querySelector("[data-widget-canvas]")?.className).toContain("xl:grid-cols-4");
    const saved = (auth.patchUILayoutSurface as ReturnType<typeof mock>).mock.calls.at(-1)?.[2] as Array<{ size: string }>;
    expect(saved.at(-1)?.size).toBe("three-quarter");
  });

  test("renders each widget as the first element of a cell that fills its row", async () => {
    // index.css stretches the first element of [data-widget-cell], so widgets
    // in one row share a height even when their own card does not fill it.
    await renderConfigured(false);
    const content = screen.getByTestId("widget-content");
    const cell = content.parentElement!;
    expect(cell.hasAttribute("data-widget-cell")).toBe(true);
    expect(cell.firstElementChild).toBe(content);
  });

  test("exits edit mode from the persistent editor toolbar", async () => {
    const onEditingChange = mock(() => undefined);
    await renderConfigured(true, onEditingChange);

    expect(screen.getByRole("toolbar", { name: "Layout editor" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(onEditingChange).toHaveBeenCalledWith(false);
  });
});

describe("WidgetCanvas dragging", () => {
  const two: WidgetDefinition[] = ["one", "two", "three"].map((name) => ({
    key: `native:${name}`, label: name, supportedSizes: ["quarter", "half", "full"], defaultSize: "quarter", defaultVisible: true,
    render: () => <section data-testid={`content-${name}`}>{name}</section>,
  }));
  const order = (container: HTMLElement) => [...container.querySelectorAll("[data-widget-id]")].map((node) => node.getAttribute("data-widget-id")!.split(":").pop());
  const transfer = { effectAllowed: "", setData: () => undefined };

  test("the other widgets move aside during a drag and the order is saved on drop", async () => {
    const { container } = render(<WidgetCanvas projectId="drag-a" slot="dashboard.home" definitions={two} editing onEditingChange={() => undefined} />);
    const frames = () => [...container.querySelectorAll<HTMLElement>("[data-widget-id]")];
    const saves = () => (auth.patchUILayoutSurface as ReturnType<typeof mock>).mock.calls.length;
    const before = saves();
    // The whole tile is the drag surface while editing.
    fireEvent.dragStart(frames()[0]!.querySelector("[data-widget-drag-surface]")!, { dataTransfer: transfer });
    fireEvent.dragOver(frames()[2]!, { dataTransfer: transfer });
    expect(order(container)).toEqual(["two", "three", "one"]);
    expect(saves()).toBe(before);
    fireEvent.drop(container.querySelector("[data-widget-canvas]")!, { dataTransfer: transfer });
    await waitFor(() => expect(saves()).toBe(before + 1));
    const saved = (auth.patchUILayoutSurface as ReturnType<typeof mock>).mock.calls.at(-1)?.[2] as Array<{ component: string }>;
    expect(saved.map((widget) => widget.component)).toEqual(["native:two", "native:three", "native:one"]);
  });

  test("a cancelled drag puts the widgets back and saves nothing", () => {
    const { container } = render(<WidgetCanvas projectId="drag-b" slot="dashboard.home" definitions={two} editing onEditingChange={() => undefined} />);
    const frames = () => [...container.querySelectorAll<HTMLElement>("[data-widget-id]")];
    const before = (auth.patchUILayoutSurface as ReturnType<typeof mock>).mock.calls.length;
    fireEvent.dragStart(screen.getByRole("button", { name: "Drag one to reorder" }), { dataTransfer: transfer });
    fireEvent.dragOver(frames()[1]!, { dataTransfer: transfer });
    expect(order(container)).toEqual(["two", "one", "three"]);
    fireEvent.dragEnd(frames()[1]!, { dataTransfer: transfer });
    expect(order(container)).toEqual(["one", "two", "three"]);
    expect((auth.patchUILayoutSurface as ReturnType<typeof mock>).mock.calls.length).toBe(before);
  });

  test("move buttons and a resize corner are offered while editing, and neither outside it", () => {
    const view = render(<WidgetCanvas projectId="drag-c" slot="dashboard.home" definitions={two} editing onEditingChange={() => undefined} />);
    expect(screen.getByRole("button", { name: "Move one later" }).className).not.toContain("sm:hidden");
    expect(view.container.querySelectorAll("[data-widget-resize-handle]")).toHaveLength(3);
    view.rerender(<WidgetCanvas projectId="drag-c" slot="dashboard.home" definitions={two} editing={false} onEditingChange={() => undefined} />);
    expect(view.container.querySelector("[data-widget-resize-handle]")).toBeNull();
    expect(view.container.querySelector("[data-widget-drag-surface]")).toBeNull();
  });
});

describe("WidgetCanvas heights", () => {
  const tall: WidgetDefinition[] = [{
    key: "native:tall", label: "Tall widget", supportedSizes: ["quarter", "half"], defaultSize: "quarter",
    defaultRows: 2, supportedRows: [1, 2],
    render: () => <section data-testid="tall-content">Tall</section>,
  }];
  const canvas = (defs: WidgetDefinition[], editing: boolean, project: string) => (
    <WidgetCanvas projectId={project} slot="dashboard.home" definitions={defs} editing={editing} onEditingChange={() => undefined} galleryRequest={1} />
  );

  test("a widget without a height fits its content, and a height spans rows at a fixed size", async () => {
    const view = render(canvas(definitions, false, "heights-a"));
    fireEvent.click(await screen.findByRole("button", { name: "Add Test widget" }));
    await screen.findByTestId("widget-content");
    const cell = () => view.container.querySelector("[data-widget-cell]") as HTMLElement;
    const item = () => view.container.querySelector("[data-widget-id]") as HTMLElement;
    expect(item().style.gridRow).toBe("");
    expect(cell().style.height).toBe("");

    view.rerender(canvas(definitions, true, "heights-a"));
    fireEvent.click(screen.getByRole("button", { name: "Medium height" }));
    await waitFor(() => expect(item().getAttribute("data-widget-rows")).toBe("2"));
    expect(item().style.gridRow).toBe("span 2");
    expect(cell().style.height).toBe("336px");
    expect(screen.getByRole("button", { name: "Medium height" }).getAttribute("aria-pressed")).toBe("true");
    const saved = (auth.patchUILayoutSurface as ReturnType<typeof mock>).mock.calls.at(-1)?.[2] as Array<{ rows?: number }>;
    expect(saved[0]?.rows).toBe(2);

    fireEvent.click(screen.getByRole("button", { name: "Fit content" }));
    await waitFor(() => expect(item().getAttribute("data-widget-rows")).toBeNull());
    const cleared = (auth.patchUILayoutSurface as ReturnType<typeof mock>).mock.calls.at(-1)?.[2] as Array<{ rows?: number }>;
    expect("rows" in cleared[0]!).toBe(false);
  });

  test("a new widget starts at its default height and offers only its supported ones", async () => {
    const view = render(canvas(tall, false, "heights-b"));
    fireEvent.click(await screen.findByRole("button", { name: "Add Tall widget" }));
    await screen.findByTestId("tall-content");
    expect(view.container.querySelector("[data-widget-id]")?.getAttribute("data-widget-rows")).toBe("2");
    view.rerender(canvas(tall, true, "heights-b"));
    expect(screen.getByRole("button", { name: "Short" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Tall" })).toBeNull();
  });

  test("a saved height the widget no longer supports falls back to fitting content", () => {
    const layout = sharedWidgetLayout([
      { id: "a", component: "native:tall", size: "quarter", rows: 3 },
      { id: "b", component: "native:tall", size: "quarter", rows: 1 },
      { id: "c", component: "native:tall", size: "quarter", rows: 9 },
    ], tall);
    expect(layout?.map((widget) => widget.rows)).toEqual([undefined, 1, undefined]);
  });
});

describe("sharedWidgetLayout", () => {
  test("reuses another scope's layout without unavailable widgets", () => {
    const layout = sharedWidgetLayout([
      { id: "a", component: "native:test", size: "three-quarter" },
      { id: "b", component: "other:missing", size: "quarter" },
      "native:test",
    ], definitions);
    expect(layout?.map((widget) => [widget.id, widget.size])).toEqual([["a", "three-quarter"], ["legacy:2:native:test", "half"]]);
    expect(sharedWidgetLayout(undefined, definitions)).toBeUndefined();
    expect(sharedWidgetLayout([], definitions)).toEqual([]);
  });
});

describe("sharedWidgetLayout with a stopped app", () => {
  const stored = [
    { id: "a", component: "native:kept", size: "half" },
    { id: "b", component: "stopped:tile", size: "half" },
    { id: "c", component: "elsewhere:tile", size: "half" },
  ];
  const known: WidgetDefinition[] = [{
    key: "native:kept", label: "Kept", supportedSizes: ["half", "full"], defaultSize: "half", render: () => null,
  }];

  test("keeps the widget of an app that is installed but not serving", () => {
    const layout = sharedWidgetLayout(stored, known, new Set(["stopped:tile"]));
    expect(layout?.map((widget) => widget.component)).toEqual(["native:kept", "stopped:tile"]);
  });

  test("still leaves out widgets this scope cannot provide", () => {
    const layout = sharedWidgetLayout(stored, known);
    expect(layout?.map((widget) => widget.component)).toEqual(["native:kept"]);
  });
});

describe("WidgetCanvas redraws", () => {
  test("an unchanged widget keeps its instance and context when the page redraws", () => {
    const seen: Array<{ instance: unknown; settings: unknown; context: unknown }> = [];
    const make = (): WidgetDefinition[] => [{
      key: "native:stable",
      label: "Stable widget",
      supportedSizes: ["half"],
      defaultSize: "half",
      defaultVisible: true,
      defaultSettings: { limit: 5 },
      render: (instance, renderContext) => {
        seen.push({ instance, settings: instance.settings, context: renderContext });
        return <section>Stable</section>;
      },
    }];
    const context = { scope: "project" as const };
    const view = render(
      <WidgetCanvas projectId="stable-project" slot="dashboard.stable" definitions={make()} context={context} editing={false} onEditingChange={() => undefined} />,
    );
    // New data on the page rebuilds the definitions with new render functions.
    view.rerender(
      <WidgetCanvas projectId="stable-project" slot="dashboard.stable" definitions={make()} context={context} editing={false} onEditingChange={() => undefined} />,
    );
    expect(seen.length).toBeGreaterThanOrEqual(2);
    const [first, last] = [seen[0], seen[seen.length - 1]];
    expect(last.instance).toBe(first.instance);
    expect(last.settings).toBe(first.settings);
    expect(last.context).toBe(first.context);
  });
});
