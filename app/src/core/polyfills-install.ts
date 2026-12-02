import { installPolyfills } from "./polyfills";

// Imported first from main.tsx so it runs before any library is evaluated.
installPolyfills();
