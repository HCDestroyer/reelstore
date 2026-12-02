import { useState, type FormEvent } from "react";
import { Button, Card, Input, Label, TextField } from "@heroui/react";
import { t } from "../i18n/es";

/** Asks for the settings PIN before letting anyone out of the player. */
export function PinGate({ pin, onSuccess, onCancel }: { pin: string; onSuccess: () => void; onCancel: () => void }) {
  const [value, setValue] = useState("");
  const [wrong, setWrong] = useState(false);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (value === pin) onSuccess();
    else {
      setWrong(true);
      setValue("");
    }
  };

  return (
    <main className="fixed inset-0 z-40 grid place-items-center bg-[var(--background)] px-4 pt-safe pb-safe">
      <Card className="w-full max-w-sm">
        <Card.Content>
          <form onSubmit={submit} className="flex flex-col gap-4">
            <div>
              <h1 className="text-xl font-bold tracking-tight">{t.pin.title}</h1>
              <p className="text-sm text-[var(--muted)]">{t.pin.help}</p>
            </div>
            <TextField value={value} onChange={(v) => { setValue(v); setWrong(false); }} isInvalid={wrong} autoFocus>
              <Label>{t.pin.label}</Label>
              <Input type="password" inputMode="numeric" autoComplete="off" />
              {wrong ? <p className="text-xs text-[var(--danger)]">{t.pin.wrong}</p> : null}
            </TextField>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onPress={onCancel}>{t.pin.cancel}</Button>
              <Button type="submit" variant="primary">{t.pin.open}</Button>
            </div>
          </form>
        </Card.Content>
      </Card>
    </main>
  );
}
