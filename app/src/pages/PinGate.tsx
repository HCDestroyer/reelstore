import { useEffect, useState } from "react";
import { Button } from "@heroui/react";
import { Lock } from "lucide-react";
import { PinSheet } from "../components/rs/PinSheet";
import { PinPad, type PinStatus } from "../components/rs/PinPad";
import { RsAlert } from "../components/rs/RsAlert";
import { attempt, isLocked, loadGuard, pinLengthOk, saveGuard, type PinGuard } from "../core/pin";
import { fmt, t } from "../i18n/es";

/** Asks for the settings PIN, with the on-screen pad, before letting anyone out of the player. Three wrong tries lock it for 30 s. */
export function PinGate({ pin, onSuccess, onCancel }: { pin: string; onSuccess: () => void; onCancel: () => void }) {
  const [value, setValue] = useState("");
  const [guard, setGuard] = useState<PinGuard>(loadGuard);
  const [status, setStatus] = useState<PinStatus>("idle");
  const [triesLeft, setTriesLeft] = useState(0);
  const [now, setNow] = useState(Date.now());

  // While locked, a clock counts down to the unlock.
  const locked = isLocked(guard, now);
  useEffect(() => {
    if (!locked) return;
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [locked]);
  useEffect(() => {
    if (status === "locked" && !locked) {
      setStatus("idle");
      setValue("");
    }
  }, [status, locked]);
  const shown: PinStatus = locked ? "locked" : status;

  const submit = () => {
    const at = Date.now();
    setNow(at);
    if (!pinLengthOk(value) || isLocked(guard, at)) return;
    const result = attempt(guard, value, pin, at);
    setGuard(result.guard);
    saveGuard(result.guard);
    if (result.kind === "ok") {
      setStatus("ok");
      onSuccess();
    } else if (result.kind === "wrong") {
      setTriesLeft(result.triesLeft);
      setStatus("wrong");
    } else {
      setStatus("locked");
      setValue("");
    }
  };

  const seconds = Math.max(0, Math.ceil((guard.lockedUntil - now) / 1000));

  return (
    <PinSheet
      label={t.pin.title}
      header={
        <>
          <span className="grid size-[52px] place-items-center rounded-[18px] bg-[var(--rs-vivid-tint)]">
            <Lock size={26} aria-hidden style={{ color: "var(--rs-vivid-text)" }} />
          </span>
          <div className="text-center short:text-left">
            <h1 className="text-xl font-bold tracking-tight">{t.pin.title}</h1>
            <p className="text-[13px] text-[var(--muted)]">{t.pin.help}</p>
          </div>
        </>
      }
      pad={<PinPad value={value} onChange={(v) => { setValue(v); if (status === "wrong") setStatus("idle"); }} onSubmit={submit} onCancel={onCancel} status={shown} />}
      notice={
        shown === "wrong" ? (
          <RsAlert kind="danger" title={triesLeft === 1 ? t.pin.wrongLast : fmt(t.pin.wrongTries, { n: triesLeft })} className="w-full" />
        ) : shown === "locked" ? (
          <RsAlert kind="warning" title={fmt(t.pin.locked, { s: seconds })} className="w-full" />
        ) : shown === "ok" ? (
          <RsAlert kind="success" title={t.pin.okTitle} className="w-full">{t.pin.okBody}</RsAlert>
        ) : (
          <span className="text-xs text-[var(--muted)]">{t.pin.hint}</span>
        )
      }
      actions={
        <>
          <Button variant="secondary" className="h-12 flex-1 rounded-3xl" onPress={onCancel}>{t.pin.cancel}</Button>
          <Button variant="primary" className="h-12 flex-[2] rounded-3xl font-bold" style={{ backgroundImage: "var(--rs-save-gradient)" }} isDisabled={!pinLengthOk(value) || shown === "locked" || shown === "ok"} onPress={submit}>
            {t.pin.open}
          </Button>
        </>
      }
    />
  );
}
