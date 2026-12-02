import { Input, Label, ListBox, Select, TextField } from "@heroui/react";
import { t } from "../i18n/es";
import { DEFAULT_DURATION_MS } from "../carousel";
import { TRANSITION_TYPES, type Transition, type TransitionType } from "../types";

interface Props {
  label: string;
  value: Transition | null;
  onChange: (value: Transition | null) => void;
  /** Adds an option for "no override" (value null), with this label. */
  inheritLabel?: string;
}

/** Transition type plus, when there is one, its duration. */
export function TransitionPicker({ label, value, onChange, inheritLabel }: Props) {
  const key = value === null ? "inherit" : value.type;
  return (
    <div className="flex flex-col gap-2">
      <span className="text-sm font-medium">{label}</span>
      <div className="flex flex-wrap items-start gap-2">
        <Select
          selectedKey={key}
          onSelectionChange={(k) => {
            if (k === "inherit") return onChange(null);
            const type = String(k) as TransitionType;
            onChange({ type, durationMs: type === "none" ? 0 : value && value.durationMs > 0 ? value.durationMs : DEFAULT_DURATION_MS });
          }}
          aria-label={label}
          className="min-w-44 flex-1"
        >
          <Select.Trigger>
            <Select.Value />
            <Select.Indicator />
          </Select.Trigger>
          <Select.Popover>
            <ListBox>
              {inheritLabel ? (
                <ListBox.Item id="inherit" textValue={inheritLabel}>
                  {inheritLabel}
                </ListBox.Item>
              ) : null}
              {TRANSITION_TYPES.map((type) => (
                <ListBox.Item key={type} id={type} textValue={t.editor.transitions[type]}>
                  {t.editor.transitions[type]}
                </ListBox.Item>
              ))}
            </ListBox>
          </Select.Popover>
        </Select>
        {value && value.type !== "none" ? (
          <TextField
            value={String(value.durationMs)}
            onChange={(v) => {
              const ms = Number(v);
              if (Number.isFinite(ms) && ms >= 0 && ms <= 5000) onChange({ ...value, durationMs: ms });
            }}
            inputMode="numeric"
            className="w-32"
            aria-label={t.editor.transitionMs}
          >
            <Label className="sr-only">{t.editor.transitionMs}</Label>
            <Input placeholder={t.editor.transitionMs} />
          </TextField>
        ) : null}
      </div>
    </div>
  );
}
