import { useEffect } from "react";
import { Button } from "@heroui/react";
import { Delete } from "lucide-react";
import { PIN_MAX } from "../../core/pin";
import { t } from "../../i18n/es";

export type PinStatus = "idle" | "wrong" | "locked" | "ok";

const DIGITS = ["1", "2", "3", "4", "5", "6", "7", "8", "9"];

/**
 * An on-screen number pad that does not depend on the system keyboard (absent or flaky on kiosk devices, and it makes
 * immersive mode jump). The physical keyboard works too: digits, Backspace, Enter and Escape.
 */
export function PinPad({ value, onChange, onSubmit, onCancel, status }: {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onCancel?: () => void;
  status: PinStatus;
}) {
  const disabled = status === "locked" || status === "ok";
  const add = (digit: string) => {
    if (disabled) return;
    onChange((status === "wrong" ? "" : value) + digit.slice(0, 1));
  };
  const back = () => {
    if (!disabled) onChange(status === "wrong" ? "" : value.slice(0, -1));
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (/^[0-9]$/.test(event.key)) add(event.key);
      else if (event.key === "Backspace") back();
      else if (event.key === "Enter") onSubmit();
      else if (event.key === "Escape") onCancel?.();
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const slots = Math.max(4, Math.min(PIN_MAX, value.length));
  const color = status === "ok" ? "var(--rs-success-solid)" : status === "wrong" || status === "locked" ? "var(--danger)" : "var(--rs-vivid)";
  const key = "h-16 w-[72px] rounded-3xl text-2xl font-semibold text-[var(--foreground)]";

  return (
    <div className="flex flex-col items-center gap-5">
      <div role="status" aria-label={t.pin.digitsEntered.replace("{n}", String(value.length))} className={`flex h-[18px] items-center gap-3.5 ${status === "wrong" ? "rs-shake" : ""}`}>
        {Array.from({ length: slots }, (_, i) => (
          <span key={i} className="size-3.5 rounded-full" style={i < value.length || status === "ok" ? { background: color } : { boxShadow: "inset 0 0 0 2px var(--border)" }} />
        ))}
      </div>
      <div className="grid grid-cols-3 gap-3">
        {DIGITS.map((d) => (
          <Button key={d} variant="secondary" className={key} isDisabled={disabled} onPress={() => add(d)} aria-label={d}>
            {d}
          </Button>
        ))}
        <span />
        <Button variant="secondary" className={key} isDisabled={disabled} onPress={() => add("0")} aria-label="0">
          0
        </Button>
        <Button variant="tertiary" className={key} isDisabled={disabled} onPress={back} aria-label={t.pin.backspace}>
          <Delete size={24} aria-hidden />
        </Button>
      </div>
    </div>
  );
}
