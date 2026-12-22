import { describe, expect, test } from "bun:test";
import { scopeFromLink } from "./projectScopeLinks";

const PROJECTS = ["alpha", "beta"];
const link = (pathname: string, search: string) =>
  scopeFromLink(pathname, new URLSearchParams(search), PROJECTS);

describe("scopeFromLink", () => {
  test("Home and Usage links set the sidebar once, then drop the parameter", () => {
    expect(link("/", "?scope=all")).toEqual({ scope: "all", strip: true });
    expect(link("/", "?project=beta")).toEqual({ scope: "project", projectId: "beta", strip: true });
    expect(link("/system", "?project=beta&tab=team")).toEqual({
      scope: "project",
      projectId: "beta",
      strip: true,
    });
    expect(link("/analytics", "?project=alpha&range=30d")).toEqual({
      scope: "project",
      projectId: "alpha",
      strip: true,
    });
  });

  test("an unknown project is dropped without changing the sidebar", () => {
    expect(link("/", "?project=deleted")).toEqual({ scope: "project", projectId: undefined, strip: true });
  });

  test("a project page keeps its parameter and moves the sidebar to its project", () => {
    expect(link("/pages/p1", "?project=beta")).toEqual({ scope: "project", projectId: "beta", strip: false });
  });

  test("global pages and other screens leave the sidebar alone", () => {
    expect(link("/pages/p1", "?scope=global")).toBeNull();
    expect(link("/agents", "?project=beta")).toBeNull();
    expect(link("/", "")).toBeNull();
  });
});

import { legacySystemTarget } from "./projectScopeLinks";
describe("Project workspace navigation", () => {
  test("migrates bookmarks with the same project, test focus and exact proposal", () => {
    const target = (s: string) => legacySystemTarget(new URLSearchParams(s));
    expect(target("project=alpha")).toBe("/?project=alpha");
    expect(target("tab=versions&project=alpha&proposal=target")).toBe(
      "/testing?project=alpha&proposal=target&tab=changes",
    );
    expect(target("tab=versions")).toBe("/testing?tab=changes&section=versions");
    expect(target("tab=communication")).toBe("/settings?tab=agent-system&panel=communication");
    expect(target("tab=team")).toBe("/settings?tab=agent-system");
    expect(target("tab=definition")).toBe("/settings?tab=agent-system&panel=definition");
    expect(target("tab=simulations&scenario=reply")).toBe("/testing?scenario=reply&tab=runs");
    expect(target("tab=scenarios")).toBe("/testing");
    expect(target("tab=evaluations")).toBe("/testing?tab=evaluations");
  });
  test("only project-scoped destinations consume the sidebar project link", () => {
    for (const path of ["/testing", "/changes", "/settings"])
      expect(link(path, "?project=beta&tab=agent-system")).toEqual({
        scope: "project",
        projectId: "beta",
        strip: true,
      });
    expect(link("/settings", "?project=beta&tab=pages")).toBeNull();
  });
});
