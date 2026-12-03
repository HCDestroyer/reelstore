import { useState, type ReactNode } from "react";
import { AlertDialog, Button, Card, Input, Label, ListBox, Select, Switch, TextField, useOverlayState } from "@heroui/react";
import { t } from "../../i18n/es";

export interface Option<V extends string> {
  value: V;
  label: string;
}

/** The "Modificado" tag next to a setting whose draft value differs from the saved one. */
export function ChangedTag({ show }: { show: boolean }) {
  return show ? (
    <span className="inline-flex h-5 items-center rounded-full bg-[var(--rs-vivid-tint)] px-2 text-[11px] font-bold text-[var(--rs-vivid-text)]">{t.settings.modified}</span>
  ) : null;
}

export function Choice<V extends string>({ label, help, value, options, onChange, changed }: {
  label: string;
  help?: string;
  value: V;
  options: readonly Option<V>[];
  onChange: (value: V) => void;
  changed?: boolean;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="flex items-center gap-2 text-sm font-medium">{label}<ChangedTag show={!!changed} /></span>
      <Select selectedKey={value} onSelectionChange={(key) => onChange(String(key) as V)} aria-label={label} className="w-full">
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
      {help ? <p className="text-xs text-[var(--muted)]">{help}</p> : null}
    </div>
  );
}

export function Toggle({ label, help, checked, onChange, changed }: { label: string; help?: string; checked: boolean; onChange: (v: boolean) => void; changed?: boolean }) {
  return (
    <div className="flex flex-col gap-1">
      {/* The knob must be inside Switch.Content (the <label>): outside it, tapping the knob does nothing. */}
      <Switch isSelected={checked} onChange={onChange} aria-label={label}>
        <Switch.Content className="flex items-center gap-3">
          <Switch.Control>
            <Switch.Thumb />
          </Switch.Control>
          <span className="text-sm font-medium">{label}</span>
          <ChangedTag show={!!changed} />
        </Switch.Content>
      </Switch>
      {help ? <p className="text-xs text-[var(--muted)]">{help}</p> : null}
    </div>
  );
}

export function NumberField({ label, help, value, min, max, onChange, changed }: {
  label: string;
  help?: string;
  value: number;
  min: number;
  max: number;
  onChange: (v: number) => void;
  changed?: boolean;
}) {
  const [text, setText] = useState(String(value));
  // A draft discarded or reset from outside shows its value again.
  const [seen, setSeen] = useState(value);
  if (value !== seen) {
    setSeen(value);
    setText(String(value));
  }
  const valid = Number.isInteger(Number(text)) && text.trim() !== "" && Number(text) >= min && Number(text) <= max;
  return (
    <TextField
      value={text}
      onChange={(v) => {
        setText(v);
        const n = Number(v);
        if (v.trim() !== "" && Number.isInteger(n) && n >= min && n <= max) {
          setSeen(n);
          onChange(n);
        }
      }}
      isInvalid={!valid}
      inputMode="numeric"
    >
      <Label className="flex items-center gap-2">{label}<ChangedTag show={!!changed} /></Label>
      <Input />
      {help ? <p className="text-xs text-[var(--muted)]">{help}</p> : null}
    </TextField>
  );
}

/** A group of settings in a rounded card. */
export function Group({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <Card className="rounded-3xl">
      <Card.Content className="flex flex-col gap-5 p-1">
        {title ? <h2 className="text-base font-semibold">{title}</h2> : null}
        {children}
      </Card.Content>
    </Card>
  );
}

/** Asks before a destructive action and says what is lost. */
export function Confirm({ state, title, body, action, onConfirm }: {
  state: ReturnType<typeof useOverlayState>;
  title: string;
  body: string;
  action: string;
  onConfirm: () => void;
}) {
  return (
    <AlertDialog isOpen={state.isOpen} onOpenChange={state.setOpen}>
      <AlertDialog.Backdrop>
        <AlertDialog.Container>
          <AlertDialog.Dialog>
            <AlertDialog.Header>
              <AlertDialog.Icon status="danger" />
              <AlertDialog.Heading>{title}</AlertDialog.Heading>
            </AlertDialog.Header>
            <AlertDialog.Body>
              <p>{body}</p>
            </AlertDialog.Body>
            <AlertDialog.Footer>
              <Button variant="tertiary" onPress={state.close}>{t.settings.cancel}</Button>
              <Button
                variant="danger"
                onPress={() => {
                  state.close();
                  onConfirm();
                }}
              >
                {action}
              </Button>
            </AlertDialog.Footer>
          </AlertDialog.Dialog>
        </AlertDialog.Container>
      </AlertDialog.Backdrop>
    </AlertDialog>
  );
}
