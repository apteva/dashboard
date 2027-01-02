import { afterEach, expect, test } from "bun:test";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { DesktopSidebar } from "./DesktopSidebar";
import { NewAgentButton } from "./NewAgentButton";

afterEach(cleanup);

function sidebar(collapsed = true) {
  render(
    <MemoryRouter>
      <DesktopSidebar collapsed={collapsed}>
        <select aria-label="Switch project" data-sidebar-hint="Switch project" data-sidebar-detail="Studio">
          <option>Studio</option>
        </select>
        <NewAgentButton iconOnly label="New agent" />
      </DesktopSidebar>
    </MemoryRouter>
  );
}

test("collapsed navigation identifies the current project and nested shortcut icons", () => {
  sidebar();
  fireEvent.pointerOver(screen.getByRole("combobox"));
  const tooltip = screen.getByRole("tooltip");
  expect(tooltip.textContent).toContain("Switch project");
  expect(tooltip.textContent).toContain("Studio");
  const shortcut = screen.getByRole("link", { name: "New agent" });
  fireEvent.pointerOver(shortcut.querySelector("path")!);
  expect(screen.getByRole("tooltip").textContent).toBe("New agent");
  fireEvent.keyDown(window, { key: "Escape" });
  expect(screen.queryByRole("tooltip")).toBeNull();
});

test("pressing a control or scrolling the sidebar dismisses the label", () => {
  sidebar();
  const project = screen.getByRole("combobox");
  fireEvent.pointerOver(project);
  fireEvent.pointerDown(project);
  expect(screen.queryByRole("tooltip")).toBeNull();
  fireEvent.pointerOver(project);
  fireEvent.scroll(screen.getByRole("navigation"));
  expect(screen.queryByRole("tooltip")).toBeNull();
});

test("expanded navigation does not duplicate visible labels", () => {
  sidebar(false);
  fireEvent.pointerOver(screen.getByRole("combobox"));
  expect(screen.queryByRole("tooltip")).toBeNull();
});
