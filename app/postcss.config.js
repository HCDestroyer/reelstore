import postcssPresetEnv from "postcss-preset-env";

// Old Android WebViews (Android 7 ships Chrome 74 and is often never updated) do not know cascade layers, oklch(),
// `inset`, `dvh` and more of what Tailwind v4 and HeroUI emit; without this the player is a blank white page.
const oldWebView = () => ({
  postcssPlugin: "reelstore-old-webview",
  Declaration(decl) {
    if (decl.__done) return;
    // `inset` (Chrome 87) -> top/right/bottom/left, which the full-screen player surface needs.
    if (decl.prop === "inset" && !decl.value.includes("var(--tw-")) {
      const parts = decl.value.match(/(?:[^\s(]+|[^\s(]*\((?:[^()]|\([^()]*\))*\))+/g) ?? [decl.value];
      const [top, right = top, bottom = top, left = right] = parts;
      for (const [prop, value] of [["top", top], ["right", right], ["bottom", bottom], ["left", left]]) {
        const copy = decl.clone({ prop, value });
        copy.__done = true;
        decl.before(copy);
      }
      decl.remove();
      return;
    }
    // `dvh` (Chrome 108): keep the `vh` value before it for WebViews that ignore it.
    if (/\d(?:dvh|svh|lvh)\b/.test(decl.value) && !decl.__done) {
      const fallback = decl.clone({ value: decl.value.replace(/(\d)(?:dvh|svh|lvh)\b/g, "$1vh") });
      fallback.__done = true;
      decl.before(fallback);
      decl.__done = true;
    }
  },
});
oldWebView.postcss = true;

export default {
  plugins: [postcssPresetEnv({ browsers: ["chrome >= 74"], stage: 2, features: { "is-pseudo-class": false } }), oldWebView()],
};
