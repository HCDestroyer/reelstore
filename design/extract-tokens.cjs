// Reads the real design tokens out of the built web player (HeroUI's CSS variables, light and dark) and writes
// design/tokens.json. Run after `cd app && npm run build`:  node design/extract-tokens.cjs
// Colours are resolved by the browser to sRGB so every platform gets the same bytes, whatever the CSS wrote (oklch, color-mix...).
const { createServer } = require("node:http");
const { readFileSync, writeFileSync, existsSync, statSync } = require("node:fs");
const { join, extname, resolve } = require("node:path");
const { chromium } = require("playwright");

const dist = resolve(__dirname, "../app/dist");
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2" };
const server = createServer((req, res) => {
  let p = join(dist, decodeURIComponent(new URL(req.url, "http://x").pathname));
  if (!existsSync(p) || statSync(p).isDirectory()) p = join(dist, "index.html");
  res.writeHead(200, { "Content-Type": types[extname(p)] ?? "application/octet-stream" }).end(readFileSync(p));
});

const COLOR_VARS = ["background", "foreground", "surface", "surface-secondary", "surface-tertiary", "surface-foreground", "overlay", "overlay-foreground", "muted", "default", "default-foreground", "accent", "accent-foreground", "success", "success-foreground", "warning", "warning-foreground", "danger", "danger-foreground", "border", "separator", "focus", "field-background", "field-foreground", "field-placeholder", "field-border", "link", "segment", "segment-foreground", "scrollbar"];
const LENGTH_VARS = ["radius", "field-radius", "border-width", "field-border-width", "spacing"];

(async () => {
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.waitForTimeout(500);

  const read = async (mode) =>
    page.evaluate(
      ({ mode, COLOR_VARS, LENGTH_VARS }) => {
        const root = document.documentElement;
        root.classList.toggle("dark", mode === "dark");
        root.setAttribute("data-theme", mode);
        const cs = getComputedStyle(root);
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 1;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        const probe = document.createElement("div");
        document.body.appendChild(probe);
        const toRgba = (cssVar) => {
          probe.style.color = "rgba(0,0,0,0)";
          probe.style.color = `var(${cssVar})`;
          const resolved = getComputedStyle(probe).color;
          if (!resolved || resolved === "rgba(0, 0, 0, 0)") return null;
          ctx.clearRect(0, 0, 1, 1);
          ctx.fillStyle = "#000";
          ctx.fillStyle = resolved;
          ctx.fillRect(0, 0, 1, 1);
          const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
          return { r, g, b, a: Math.round((a / 255) * 1000) / 1000 };
        };
        const colors = {};
        for (const name of COLOR_VARS) {
          if (!cs.getPropertyValue(`--${name}`).trim()) continue;
          const c = toRgba(`--${name}`);
          if (c) colors[name] = c.a === 1 ? "#" + [c.r, c.g, c.b].map((n) => n.toString(16).padStart(2, "0")).join("") : `rgba(${c.r},${c.g},${c.b},${c.a})`;
        }
        // Lengths resolved to px by the browser (calc(), rem...) so every platform reads plain numbers.
        const lengths = {};
        for (const name of LENGTH_VARS) {
          if (!cs.getPropertyValue(`--${name}`).trim()) continue;
          probe.style.width = "0px";
          probe.style.width = `var(--${name})`;
          lengths[name] = parseFloat(getComputedStyle(probe).width);
        }
        const rs = {};
        for (const sheet of document.styleSheets) {
          let rules = [];
          try { rules = [...sheet.cssRules]; } catch { continue; }
          const walk = (list) => list.forEach((r) => { if (r.style) for (const p of r.style) if (p.startsWith("--rs-")) rs[p.slice(5)] = cs.getPropertyValue(p).trim(); if (r.cssRules) walk([...r.cssRules]); });
          walk(rules);
        }
        const body = getComputedStyle(document.body);
        const font = { family: body.fontFamily, size: body.fontSize, lineHeight: body.lineHeight, weight: body.fontWeight };
        const all = [...document.styleSheets].flatMap((s) => { try { return [...s.cssRules]; } catch { return []; } });
        const names = new Set();
        const scan = (rules) => rules.forEach((r) => { if (r.style) for (const p of r.style) if (p.startsWith("--")) names.add(p); if (r.cssRules) scan([...r.cssRules]); });
        scan(all);
        return { colors, lengths, font, rs, variableNames: [...names].sort() };
      },
      { mode, COLOR_VARS, LENGTH_VARS },
    );

  const light = await read("light");
  const dark = await read("dark");
  await browser.close();
  server.close();

  const tokens = {
    $comment: "Generated by design/extract-tokens.cjs from the built web player. Do not edit by hand: change the web theme and re-run.",
    colors: { light: light.colors, dark: dark.colors },
    lengths: light.lengths,
    // Brand tokens that are not HeroUI variables (--rs-*): gradients, shadows, alert and section colours. Verbatim CSS values.
    brand: { light: light.rs, dark: dark.rs },
    font: { ...light.font, note: "HeroUI uses the system UI font. Native fronts use their system font too; a bundled font (desktop) must match it in size and weight." },
  };
  writeFileSync(join(__dirname, "tokens.json"), JSON.stringify(tokens, null, 2) + "\n");
  console.log(`colors: light ${Object.keys(light.colors).length}, dark ${Object.keys(dark.colors).length}; lengths: ${Object.keys(light.lengths).join(", ")}`);
  console.log(`${light.variableNames.length} custom properties exist in the CSS; extracted the ones listed in COLOR_VARS / LENGTH_VARS`);
  console.log(`font: ${light.font.family} ${light.font.size}`);
})().catch((e) => { console.error(e); process.exit(1); });
