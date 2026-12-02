import { ListBox, Select } from "@heroui/react";

export interface Option<V extends string> {
  value: V;
  label: string;
}

interface Props<V extends string> {
  label: string;
  value: V;
  options: readonly Option<V>[];
  onChange: (value: V) => void;
  className?: string;
  /** Shows the label above (default) or keeps it for screen readers only. */
  hideLabel?: boolean;
}

/** A labelled single-choice dropdown; the label doubles as the accessible name. */
export function SelectField<V extends string>({ label, value, options, onChange, className = "w-full", hideLabel = false }: Props<V>) {
  return (
    <div className={`flex flex-col gap-1 ${className}`}>
      <span className={hideLabel ? "sr-only" : "text-sm font-medium"}>{label}</span>
      <Select selectedKey={value} onSelectionChange={(key) => key !== null && onChange(String(key) as V)} aria-label={label} className="w-full">
        <Select.Trigger>
          <Select.Value />
          <Select.Indicator />
        </Select.Trigger>
        <Select.Popover>
          <ListBox>
            {options.map((o) => (
              <ListBox.Item key={o.value} id={o.value} textValue={o.label}>
                {o.label}
              </ListBox.Item>
            ))}
          </ListBox>
        </Select.Popover>
      </Select>
    </div>
  );
}
