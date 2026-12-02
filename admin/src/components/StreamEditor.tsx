import { useState } from "react";
import { Alert, Button, Chip, Input, Label, Switch, TextField, toast, type UseOverlayStateReturn } from "@heroui/react";
import { Plug } from "lucide-react";
import { api, ApiError } from "../api";
import { fmt, t } from "../i18n/es";
import { streamProtocol, validateStreamForm, viaFor } from "../streams";
import type { Group, Stream, StreamCapabilities, StreamMode, StreamTestResult } from "../types";
import { ResponsiveOverlay } from "./ResponsiveOverlay";
import { SelectField } from "./SelectField";
import { ShareGroups } from "./ShareGroups";

interface Props {
  state: UseOverlayStateReturn;
  /** Stream being edited, or undefined to create one. */
  stream?: Stream;
  groups: readonly Group[];
  capabilities?: StreamCapabilities;
  onSaved: () => void;
}

export function StreamEditor(props: Props) {
  // Mounted only while open, so every open starts from fresh fields.
  return props.state.isOpen ? <Form key={props.stream?.id ?? "new"} {...props} /> : null;
}

function Form({ state, stream, groups, capabilities, onSaved }: Props) {
  const [name, setName] = useState(stream?.name ?? "");
  const [url, setUrl] = useState(stream?.url ?? "");
  const [mode, setMode] = useState<StreamMode>(stream?.mode ?? "auto");
  const [transcode, setTranscode] = useState(stream?.transcode ?? false);
  const [groupIds, setGroupIds] = useState<string[]>(stream?.groupIds ?? []);
  const [submitted, setSubmitted] = useState(false);
  const [pending, setPending] = useState(false);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<StreamTestResult | null>(null);

  const protocol = streamProtocol(url);
  const via = viaFor(mode, protocol);
  const problems = validateStreamForm({ name, url, mode });
  const needsFfmpeg = via === "server" && capabilities !== undefined && !capabilities.ffmpeg;
  const needsSrt = via === "server" && protocol === "srt" && capabilities?.ffmpeg === true && !capabilities.protocols.srt;
  const urlMessage = problems.url === "empty" ? t.streams.urlEmpty : problems.url === "invalid" ? t.streams.urlInvalid : problems.url === "direct-not-possible" ? t.streams.urlDirect : null;

  const test = async () => {
    if (problems.url) return setSubmitted(true);
    setTesting(true);
    setResult(null);
    try {
      setResult(await api.testStream({ url: url.trim(), mode, transcode }));
    } catch (e) {
      setResult({ ok: false, error: e instanceof ApiError ? e.message : String(e) });
    } finally {
      setTesting(false);
    }
  };

  const save = async () => {
    setSubmitted(true);
    if (problems.name || problems.url || needsFfmpeg || needsSrt) return;
    setPending(true);
    try {
      const draft = { name: name.trim(), url: url.trim(), mode, transcode: via === "server" && transcode, groupIds };
      if (stream) await api.updateStream(stream.id, draft);
      else await api.createStream(draft);
      toast.success(t.streams.saved);
      onSaved();
      state.close();
    } catch (e) {
      toast.danger(fmt(t.streams.saveFailed, { detail: e instanceof ApiError ? e.message : String(e) }));
    } finally {
      setPending(false);
    }
  };

  return (
    <ResponsiveOverlay
      state={state}
      size="lg"
      title={stream ? t.streams.edit : t.streams.new}
      footer={
        <>
          <Button variant="tertiary" onPress={state.close}>{t.streams.cancel}</Button>
          <Button variant="primary" onPress={() => void save()} isPending={pending}>{t.streams.save}</Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        <TextField value={name} onChange={setName} isInvalid={submitted && problems.name} autoFocus>
          <Label>{t.streams.name}</Label>
          <Input placeholder={t.streams.namePlaceholder} />
          {submitted && problems.name ? <p className="text-xs text-[var(--danger)]">{t.streams.nameRequired}</p> : null}
        </TextField>

        <TextField value={url} onChange={(v) => { setUrl(v); setResult(null); }} isInvalid={(submitted || url !== "") && urlMessage !== null && (submitted || problems.url === "direct-not-possible")}>
          <Label>{t.streams.url}</Label>
          <Input placeholder={t.streams.urlPlaceholder} autoComplete="off" autoCapitalize="none" spellCheck={false} className="font-mono text-xs" />
          <p className={`text-xs ${urlMessage && (submitted || problems.url === "direct-not-possible") ? "text-[var(--danger)]" : "text-[var(--muted)]"}`}>
            {urlMessage && (submitted || problems.url === "direct-not-possible") ? urlMessage : t.streams.urlHelp}
          </p>
        </TextField>

        {protocol ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <Chip size="sm">{t.streams.proto[protocol]}</Chip>
            <Chip size="sm" color={via === "server" ? "accent" : "default"}>{t.streams.via[via]}</Chip>
          </div>
        ) : null}

        <div className="flex flex-col gap-1">
          <SelectField<StreamMode>
            label={t.streams.delivery}
            value={mode}
            onChange={setMode}
            options={[
              { value: "auto", label: t.streams.auto },
              { value: "direct", label: t.streams.direct },
              { value: "server", label: t.streams.server },
            ]}
          />
          <p className="text-xs text-[var(--muted)]">{t.streams.deliveryHelp}</p>
        </div>

        {via === "server" ? (
          <div className="flex flex-col gap-1">
            <Switch isSelected={transcode} onChange={setTranscode} aria-label={t.streams.transcode}>
              <Switch.Content className="flex items-center gap-3">
                <Switch.Control>
                  <Switch.Thumb />
                </Switch.Control>
                <span className="text-sm font-medium">{t.streams.transcode}</span>
              </Switch.Content>
            </Switch>
            <p className="text-xs text-[var(--muted)]">{t.streams.transcodeHelp}</p>
          </div>
        ) : null}

        {needsFfmpeg ? (
          <Alert status="warning">
            <Alert.Content>
              <Alert.Title>{t.streams.noFfmpeg}</Alert.Title>
              <Alert.Description>{t.streams.noFfmpegHelp}</Alert.Description>
            </Alert.Content>
          </Alert>
        ) : null}
        {needsSrt ? (
          <Alert status="warning">
            <Alert.Content>
              <Alert.Description>{t.streams.noSrt}</Alert.Description>
            </Alert.Content>
          </Alert>
        ) : null}

        <div className="flex flex-col gap-2">
          <div>
            <Button variant="secondary" onPress={() => void test()} isPending={testing} isDisabled={!url.trim()}>
              <Plug size={16} aria-hidden />
              {testing ? t.streams.testing : t.streams.test}
            </Button>
          </div>
          {result ? (
            <Alert status={result.ok ? "success" : "danger"}>
              <Alert.Content>
                <Alert.Description>{result.ok ? t.streams.testOk : fmt(t.streams.testFail, { detail: result.error ?? "—" })}</Alert.Description>
              </Alert.Content>
            </Alert>
          ) : null}
        </div>

        <ShareGroups groups={groups} value={groupIds} onChange={setGroupIds} />
      </div>
    </ResponsiveOverlay>
  );
}
