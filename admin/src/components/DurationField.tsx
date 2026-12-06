import { useEffect, useState } from "react";
import { Input, Label, TextField } from "@heroui/react";
import { fmt, t } from "../i18n/es";
import { parseDuration, spokenDuration } from "../overlays";

interface Props {
  label: string;
  /** The time, in milliseconds. */
  valueMs: number;
  minMs: number;
  maxMs: number;
  onChange: (ms: number) => void;
  className?: string;
}

/**
 * A time typed the way people say it: 90, 1:30, 2 min, 1 h 30 min. It shows what it understood ("= 1 min 30 s") while typing, says when it did
 * not, keeps the value inside its limits, and tidies the text up when the field is left. The value is kept in milliseconds.
 */
export function DurationField({ label, valueMs, minMs, maxMs, onChange, className }: Props) {
  const [text, setText] = useState(spokenDuration(valueMs));
  const [focused, setFocused] = useState(false);
  const [bad, setBad] = useState(false);
  const [clamped, setClamped] = useState(false);
  useEffect(() => {
    if (!focused) {
      setText(spokenDuration(valueMs));
      setBad(false);
    }
  }, [valueMs, focused]);

  const typed = parseDuration(text);
  const understood = typed === null ? null : Math.min(maxMs, Math.max(minMs, Math.round(typed * 1000)));

  return (
    <TextField
      value={text}
      className={className}
      onChange={(v) => {
        setText(v);
        const seconds = parseDuration(v);
        if (seconds === null) {
          setBad(v.trim() !== "");
          setClamped(false);
          return;
        }
        setBad(false);
        const ms = Math.round(seconds * 1000);
        const limited = Math.min(maxMs, Math.max(minMs, ms));
        setClamped(limited !== ms);
        onChange(limited);
      }}
      isInvalid={bad}
    >
      <Label>{label}</Label>
      <Input
        inputMode="text"
        autoComplete="off"
        placeholder="90, 1:30, 2 min"
        onFocus={(e) => {
          setFocused(true);
          e.currentTarget.select();
        }}
        onBlur={() => {
          setFocused(false);
          setClamped(false);
        }}
      />
      <p className="text-xs text-[var(--muted)]" aria-live="polite" data-testid="duration-hint">
        {bad ? (
          <span className="text-[var(--danger)]">{t.overlays.durationInvalid}</span>
        ) : clamped && understood !== null ? (
          fmt(t.overlays.durationClamped, { value: spokenDuration(understood), min: spokenDuration(minMs), max: spokenDuration(maxMs) })
        ) : focused && understood !== null ? (
          fmt(t.overlays.durationUnderstood, { value: spokenDuration(understood) })
        ) : (
          t.overlays.durationHelp
        )}
      </p>
    </TextField>
  );
}
