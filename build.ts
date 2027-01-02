import { $ } from "bun";
import { rmSync, mkdirSync } from "fs";

// Step 0: Clean old builds
rmSync("./dist", { recursive: true, force: true });
mkdirSync("./dist", { recursive: true });

// Step 0.5: Code-gen the vendor entry files from React's actual
// runtime surface so we never miss an internal symbol. See
// scripts/gen-vendor-entries.ts — the generator enumerates every
// key Object.keys(require(<module>)) returns and emits a TS file
// that re-exports each as a real ESM named export. Stops the
// "does not provide an export named X" / "Cannot read properties
// of undefined" class of bug for good.
console.log("Generating vendor entry files...");
{
  const proc = Bun.spawn(["bun", "run", "./scripts/gen-vendor-entries.ts"], {
    stdout: "inherit",
    stderr: "inherit",
  });
  const code = await proc.exited;
  if (code !== 0) {
    console.error("vendor entry generation failed");
    process.exit(code);
  }
}

// Step 1: Build Tailwind CSS
console.log("Building CSS...");
await $`bunx @tailwindcss/cli -i ./src/index.css -o ./dist/style.css --minify`.quiet();

// Step 2: Bundle JS/TSX
//
// Externalize React so the host and every dynamically-imported
// panel resolve to the SAME React instance via the importmap.
// Without this the main bundle ships its own copy of React, the
// panel imports another copy from /vendor/react.mjs, hooks from
// the panel hit a null dispatcher in the host's render context,
// and the browser throws "Invalid hook call. … You might have
// more than one copy of React in the same app." React's hook
// system relies on a module-level dispatcher pointer — that only
// works when every component that calls a hook shares one React.
console.log("Building JS...");
const result = await Bun.build({
  entrypoints: ["./src/main.tsx"],
  outdir: "./dist",
  target: "browser",
  format: "esm",
  splitting: true,
  minify: true,
  sourcemap: "linked",
  external: [
    "react",
    "react/jsx-runtime",
    "react/jsx-dev-runtime",
    "react-dom",
    "react-dom/client",
    "@apteva/ui-kit",
  ],
  // NODE_ENV=production so JSX compiles to `jsx()` from the prod
  // runtime (vendor/react-jsx-runtime.mjs exports Fragment / jsx /
  // jsxs). Without this, Bun emits `jsxDEV()` from the dev runtime
  // — which the importmap routes to the same vendor file that
  // doesn't export jsxDEV → SyntaxError on every component load.
  // Also strips React's dev-only warnings = smaller bundle.
  define: {
    "process.env.NODE_ENV": '"production"',
  },
  naming: {
    // Keep the application entry distinguishable from lazy route chunks.
    // Several route files are also named main.tsx, so matching `main-*`
    // after a split build can otherwise select the wrong output for HTML.
    entry: "entry-[name]-[hash].[ext]",
    chunk: "[name]-[hash].[ext]",
    asset: "[name]-[hash].[ext]",
  },
});

if (!result.success) {
  console.error("Build failed:");
  for (const log of result.logs) {
    console.error(log);
  }
  process.exit(1);
}

// Step 2.5: Vendor bundles for panel importmap.
//
// Panels live in each app's repo and are loaded dynamically via
// `import(<panel.entry>)`. They reference React with bare specifiers
// (`import { useState } from "react"`) and rely on the importmap in
// index.html to resolve those to the dashboard's bundled copy.
// Without this, every panel would either bundle its own React (size +
// version skew) or break.
console.log("Building vendor (react, react/jsx-runtime) for panel importmap...");
mkdirSync("./dist/vendor", { recursive: true });
// Split into two builds so we can externalize "react" for the
// jsx-runtime and react-dom entries (they'll resolve "react" via
// the importmap → /vendor/react.mjs at runtime, sharing the one
// React instance) while NOT externalizing "react" for the entry
// that's *supposed* to BE that one React. If we used a single
// build with external: ["react", …], vendor/react.mjs would end
// up importing "react" externally and the importmap would route
// that bare specifier back to /vendor/react.mjs — a cycle.
const vendorReact = await Bun.build({
  entrypoints: ["./vendor/react.entry.ts"],
  outdir: "./dist/vendor",
  target: "browser",
  format: "esm",
  minify: true,
  splitting: false,
  naming: "[name].mjs",
  define: { "process.env.NODE_ENV": '"production"' },
  // No `external` — this entry IS the React the importmap points
  // every other consumer at, so it must contain React's source.
});
if (!vendorReact.success) {
  console.error("Vendor (react) build failed:");
  for (const log of vendorReact.logs) console.error(log);
  process.exit(1);
}

const vendor = await Bun.build({
  entrypoints: [
    "./vendor/react-jsx-runtime.entry.ts",
    "./vendor/react-dom.entry.ts",
    "./vendor/react-dom-client.entry.ts",
  ],
  outdir: "./dist/vendor",
  target: "browser",
  format: "esm",
  minify: true,
  splitting: false,
  naming: "[name].mjs",
  define: { "process.env.NODE_ENV": '"production"' },
  // Externalize "react" ONLY — these vendors all import React
  // internally and we want them to share the single instance via
  // the importmap. Crucially DO NOT externalize "react/jsx-runtime"
  // / "react-dom" / "react-dom/client" themselves: those bare
  // specifiers route to THIS file via the importmap at runtime,
  // so externalizing them creates a self-import cycle and the
  // bundle's `import * as Mod from "<self>"` returns an empty
  // module — every named export comes back undefined. That's the
  // bug behind "fj is not a function" / "Cannot read properties
  // of undefined (reading 'S')" — vendor file imported itself.
  external: ["react"],
})
if (!vendor.success) {
  console.error("Vendor build failed:");
  for (const log of vendor.logs) console.error(log);
  process.exit(1);
}

// Step 2.6: Build @apteva/ui-kit and copy to /vendor/ui-kit.mjs so the
// dashboard's importmap can hand it out to every panel + chat-attachment
// component as a peer module. ui-kit is a thin React component library
// (Card / CardHeader / StatusPill / …) that owns the visual language;
// React stays external so it shares the host's instance. Built fresh on
// every dashboard build — the source-of-truth lives at
// frontends/apteva/ui-kit.
console.log("Building @apteva/ui-kit for panel importmap...");
{
  const uiKitBuild = new URL("../ui-kit/scripts/build.ts", import.meta.url).pathname;
  const proc = Bun.spawn(["bun", "run", uiKitBuild], {
    stdout: "inherit",
    stderr: "inherit",
  });
  const code = await proc.exited;
  if (code !== 0) {
    console.error("ui-kit build failed");
    process.exit(code);
  }
  const uiKitDist = new URL("../ui-kit/dist/ui-kit.mjs", import.meta.url).pathname;
  const { copyFileSync, existsSync: exists } = await import("fs");
  if (!exists(uiKitDist)) {
    console.error(`ui-kit dist not found at ${uiKitDist}`);
    process.exit(1);
  }
  copyFileSync(uiKitDist, "./dist/vendor/ui-kit.mjs");
}

// Run after Bun's name-rewriting step (rename below) so the verifier
// imports react.mjs at its final path. Inserted later — see the
// renames block.
// Bun's `[name]` keeps the `.entry` segment — rename to clean filenames
// the importmap can address.
const { renameSync, existsSync } = await import("fs");
const renames: [string, string][] = [
  ["./dist/vendor/react.entry.mjs", "./dist/vendor/react.mjs"],
  ["./dist/vendor/react-jsx-runtime.entry.mjs", "./dist/vendor/react-jsx-runtime.mjs"],
  ["./dist/vendor/react-dom.entry.mjs", "./dist/vendor/react-dom.mjs"],
  ["./dist/vendor/react-dom-client.entry.mjs", "./dist/vendor/react-dom-client.mjs"],
];
for (const [from, to] of renames) {
  if (existsSync(from)) renameSync(from, to);
}

// Verify the built vendor/react.mjs actually exports every name the
// entry promised. Runs against the Bun runtime that produced it; a
// failure here means a typo in vendor/react.entry.ts (or a React
// API that genuinely went away) — better to fail the dashboard
// build now than ship broken panels.
{
  const verifyURL = new URL("./scripts/verify-vendor.ts", import.meta.url).pathname;
  const proc = Bun.spawn(["bun", "run", verifyURL], {
    stdout: "inherit",
    stderr: "inherit",
  });
  const code = await proc.exited;
  if (code !== 0) {
    console.error("vendor verification failed");
    process.exit(code);
  }
}

// Step 3: Generate index.html with hashed paths
const jsOutput = result.outputs.find(
  (o) => o.path.endsWith(".js") && /\/entry-main-[^/]+\.js$/.test(o.path),
);
if (!jsOutput) {
  console.error("Build succeeded but the dashboard entry bundle was not emitted");
  process.exit(1);
}
const jsFile = jsOutput.path.split("/").pop();

const themeBootstrap = `(function() {
      try {
        var saved = JSON.parse(localStorage.getItem('apteva.appearance') || '{}');
        var theme = (saved.theme === 'clean' || saved.theme === 'terminal') ? saved.theme : 'terminal';
        var mode  = (saved.mode === 'light' || saved.mode === 'dark') ? saved.mode :
                    (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
        document.documentElement.setAttribute('data-theme', theme);
        document.documentElement.setAttribute('data-mode', mode);
      } catch (e) {
        document.documentElement.setAttribute('data-theme', 'terminal');
        document.documentElement.setAttribute('data-mode', 'dark');
      }
    })();`;
const importMap = `{
        "imports": {
          "react": "/vendor/react.mjs",
          "react/jsx-runtime": "/vendor/react-jsx-runtime.mjs",
          "react/jsx-dev-runtime": "/vendor/react-jsx-runtime.mjs",
          "react-dom": "/vendor/react-dom.mjs",
          "react-dom/client": "/vendor/react-dom-client.mjs",
          "@apteva/ui-kit": "/vendor/ui-kit.mjs"
        }
      }`;
const scriptHash = (source: string) =>
  new Bun.CryptoHasher("sha256").update(source).digest("base64");
const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'sha256-${scriptHash(themeBootstrap)}' 'sha256-${scriptHash(importMap)}'`,
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: blob: https:",
  "media-src 'self' data: blob: https:",
  "connect-src 'self' ws: wss:",
  "frame-src 'self' https:",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

const html = `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content" />
    <meta http-equiv="Content-Security-Policy" content="${contentSecurityPolicy}" />
    <title>Apteva</title>

    <!-- Favicons. Opaque orange tile with a white mark; avoids Safari's
         transparent-icon badge and dark-tile border behavior. -->
    <link rel="icon" type="image/svg+xml" href="/favicon-inverse.svg?v=20260525h" />
    <link rel="icon" type="image/png" sizes="512x512" href="/favicon-inverse.png?v=20260525h" />
    <link rel="shortcut icon" href="/favicon-inverse.ico?v=20260525h" />
    <link rel="mask-icon" href="/safari-pinned-tab.svg?v=20260525h" color="#ff7a00" />
    <link rel="apple-touch-icon" href="/apple-touch-icon-inverse.png?v=20260525h" />

    <!-- Theme bootstrap — runs synchronously before any render so the
         first paint already has the right data-theme/data-mode set.
         Without this, every cold load flashes the default theme for
         one frame before the React tree picks up localStorage. -->
    <script>${themeBootstrap}</script>

    <!-- Webfonts — JetBrains Mono drives the Terminal theme, Inter
         drives Clean. Both come from the same Google Fonts request;
         display=swap means we render with the system fallback first
         and re-flow when the network catches up rather than blocking
         on font load. -->
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600;700&display=swap" rel="stylesheet" />
    <link rel="stylesheet" href="/style.css" />
    <!-- Importmap so dynamically-loaded panel modules import React from the host -->
    <script type="importmap">${importMap}</script>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/${jsFile}"></script>
  </body>
</html>`;

await Bun.write("./dist/index.html", html);

// AudioWorklet modules must be served as ordinary same-origin JavaScript.
// Loading this processor from a blob URL is rejected by Safari and by strict
// script-src CSP implementations.
{
  const { copyFileSync } = await import("fs");
  copyFileSync("./src/realtime/capture-worklet.js", "./dist/realtime-capture-worklet.js");
}

// Ship local integration marks alongside the dashboard for offline use.
{
  const { cpSync } = await import("fs");
  cpSync("./integration-icons", "./dist/integration-icons", { recursive: true });
}

// Copy favicons into dist/ so the server's embedded static tree serves
// them. Skipped silently if missing so a checkout without the icons
// still builds.
{
  const { copyFileSync, existsSync: exists } = await import("fs");
  for (const f of [
    "favicon.svg",
    "favicon.png",
    "favicon.ico",
    "favicon-orange.svg",
    "favicon-orange.png",
    "favicon-orange.ico",
    "favicon-safari.svg",
    "favicon-safari.png",
    "favicon-safari.ico",
    "favicon-dark.svg",
    "favicon-dark.png",
    "favicon-dark.ico",
    "favicon-tab.svg",
    "favicon-tab.png",
    "favicon-tab.ico",
    "favicon-inverse.svg",
    "favicon-inverse.png",
    "favicon-inverse.ico",
    "safari-pinned-tab.svg",
    "apteva-mark-mask.png",
    "apteva-server.svg",
    "apple-touch-icon.png",
    "apple-touch-icon-orange.png",
    "apple-touch-icon-safari.png",
    "apple-touch-icon-dark.png",
    "apple-touch-icon-tab.png",
    "apple-touch-icon-inverse.png",
  ]) {
    if (exists(`./${f}`)) copyFileSync(`./${f}`, `./dist/${f}`);
  }
}

console.log("\nBuild complete:");
for (const output of result.outputs) {
  const size = (output.size / 1024).toFixed(1);
  console.log(`  ${output.path.split("/").pop()} (${size} KB)`);
}
console.log("  style.css");
console.log("  index.html");
console.log("  realtime-capture-worklet.js");
console.log("  favicons + safari-pinned-tab.svg + apple-touch-icon.png");
