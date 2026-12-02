import { useState } from "react";
import { Alert, Chip, Modal, Spinner, type UseOverlayStateReturn } from "@heroui/react";
import { fmt, t } from "../i18n/es";
import { previewUrl } from "../streams";
import { useSession } from "../store/session";
import type { Stream } from "../types";
import { LiveVideo, type LiveState } from "./LiveVideo";

/** Watch a stream in the panel (a server-converted one takes a few seconds to start the first time). */
export function StreamPreview({ state, stream }: { state: UseOverlayStateReturn; stream: Stream | null }) {
  return (
    <Modal state={state}>
      <Modal.Backdrop>
        <Modal.Container size="lg" scroll="inside">
          <Modal.Dialog>
            <Modal.CloseTrigger />
            <Modal.Header>
              <Modal.Heading>{stream ? fmt(t.streams.previewTitle, { name: stream.name }) : t.streams.preview}</Modal.Heading>
            </Modal.Header>
            <Modal.Body>{state.isOpen && stream ? <Body stream={stream} /> : null}</Modal.Body>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  );
}

function Body({ stream }: { stream: Stream }) {
  const token = useSession((s) => s.token);
  const [status, setStatus] = useState<{ state: LiveState; detail?: string }>({ state: "connecting" });
  const url = previewUrl(stream, token);
  return (
    <div className="flex flex-col gap-3">
      {url === null ? (
        <p className="py-6 text-center text-sm text-[var(--muted)]">{t.streams.previewUnavailable}</p>
      ) : (
        <div className="relative aspect-video overflow-hidden rounded-xl bg-black">
          <LiveVideo key={url} src={url} controls className="h-full w-full object-contain" onState={(state, detail) => setStatus({ state, detail })} />
          {status.state === "connecting" ? (
            <div className="pointer-events-none absolute inset-0 grid place-items-center text-white">
              <div className="flex items-center gap-2 rounded-full bg-black/60 px-3 py-1.5 text-sm">
                <Spinner size="sm" />
                {t.preview.connecting}
              </div>
            </div>
          ) : null}
        </div>
      )}
      {status.state === "error" ? (
        <Alert status="danger">
          <Alert.Content>
            <Alert.Description>{fmt(t.preview.liveError, { detail: status.detail ?? "—" })}</Alert.Description>
          </Alert.Content>
        </Alert>
      ) : null}
      <div className="flex flex-wrap items-center gap-1.5">
        <Chip size="sm">{stream.protocol ? t.streams.proto[stream.protocol] : "?"}</Chip>
        <Chip size="sm">{t.streams.via[stream.via]}</Chip>
        {status.state === "playing" ? <Chip size="sm" color="danger">{t.preview.live}</Chip> : null}
      </div>
    </div>
  );
}
