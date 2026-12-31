import { expect, test } from "bun:test";
import { agentTemplates, integrations } from "./api";

test("Weather uses the bundled OpenMeteo icon across catalog, connections and templates", async () => {
  const original = globalThis.fetch;
  const slug = "openmeteo-weather";
  const logo = "https://example.invalid/favicon";
  const icon = "/integration-icons/openmeteo-weather.png";
  const connection = { app_slug: slug, name: "Weather", logo };
  const unrelated = { app_slug: "another-service", name: "OpenMeteo", logo };
  const responses = [
    [{ slug, logo }],
    { slug, logo },
    [connection, unrelated],
    { app_slug: slug },
    [{ resolved_logos: [
      { kind: "integration", slug, icon_url: logo },
      { kind: "app", slug, icon_url: logo },
    ] }],
  ];
  globalThis.fetch = (async (_input: unknown) => Response.json(responses.shift())) as typeof fetch;
  try {
    expect((await integrations.catalog())[0].logo).toBe(icon);
    expect((await integrations.app(slug)).logo).toBe(icon);
    expect((await integrations.connections()).map(row => row.logo)).toEqual([icon, logo]);
    expect((await integrations.get(1)).logo).toBe(icon);
    expect((await agentTemplates.list())[0].resolved_logos?.map(row => row.icon_url)).toEqual([icon, logo]);
    expect(await Bun.file(new URL(".." + icon, import.meta.url)).exists()).toBe(true);
  } finally {
    globalThis.fetch = original;
  }
});
