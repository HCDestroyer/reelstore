import { Button } from "@heroui/react";
import { Moon, Sun } from "lucide-react";
import { t } from "../i18n/es";
import { resolveTheme, usePrefs } from "../store/prefs";

export function ThemeToggle() {
  const theme = usePrefs((s) => s.theme);
  const setTheme = usePrefs((s) => s.setTheme);
  const dark = resolveTheme(theme) === "dark";
  return (
    <Button isIconOnly variant="secondary" size="sm" aria-label={t.nav.theme} onPress={() => setTheme(dark ? "light" : "dark")}>
      {dark ? <Sun size={18} aria-hidden /> : <Moon size={18} aria-hidden />}
    </Button>
  );
}
