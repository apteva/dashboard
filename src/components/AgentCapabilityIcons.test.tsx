import { afterEach, expect, test } from "bun:test";
import { cleanup, render, screen } from "@testing-library/react";
import type { ConnectionInfo, MCPServer } from "../api";
import { AgentCapabilityIcons, agentCardCapabilities } from "./AgentCapabilityIcons";

afterEach(cleanup);

const catalog = {
  apps: [],
  connections: [{id: 7, name: "Weather", app_name: "OpenMeteo", logo: "/weather.png"}] as ConnectionInfo[],
  inventory: [{name: "weather", connection_id: 7}] as MCPServer[],
};
const bridge = {name: "apteva-system"};

test("workspace capabilities exclude messaging but retain optional management and custom servers", () => {
  const keys = agentCardCapabilities([bridge, {name: "apteva-server"}, {name: "analytics"}], [], catalog).map(c => c.key);
  expect(keys.sort()).toEqual(["mcp:analytics", "mcp:apteva-server"]);
});

for (const compact of [false, true]) {
  test(`integration icons have no white mat or messaging badge in ${compact ? "list" : "card"} view`, () => {
    render(<AgentCapabilityIcons compact={compact} attached={[bridge, {name: "weather"}]} skills={[]} catalog={catalog} />);
    const badge = screen.getByRole("img", {name: "integration: OpenMeteo"});
    expect(badge.querySelector("img")?.getAttribute("src")).toBe("/weather.png");
    expect(badge.querySelector(".bg-white")).toBeNull();
    expect(screen.getAllByRole("img")).toHaveLength(1);
    expect(screen.queryByText("+1")).toBeNull();
  });
}

test("an agent with just the messaging bridge has no optional attachments", () => {
  render(<AgentCapabilityIcons attached={[bridge]} skills={[]} catalog={catalog} />);
  expect(screen.getByText("None attached")).toBeTruthy();
});

test("the local route wins over stale names, duplicate labels and rotating URL parameters", () => {
  const inventory = [
    {id: 3, name: "openmeteo", connection_id: 1},
    {id: 4, name: "openmeteo-weather", connection_id: 7, proxy_config: {name: "openmeteo-weather", url: "http://127.0.0.1:15280/mcp/4?generation=2"}},
  ] as MCPServer[];
  const attached = [{name: "openmeteo", url: "http://127.0.0.1:15280/mcp/4?generation=1"}];
  const result = agentCardCapabilities(attached, [], { ...catalog, inventory });
  expect(result).toMatchObject([{key: "connection:7", src: "/weather.png"}]);
  for (const url of ["https://example.test/mcp/4", "http://localhost/mcp/5"]) {
    expect(agentCardCapabilities([{name:"other",url}], [], {...catalog, inventory})[0]?.kind).toBe("mcp");
  }
});
