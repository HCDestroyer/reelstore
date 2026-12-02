import { Spinner } from "@heroui/react";
import { usePlayer } from "../store/player";
import { fmt, t } from "../i18n/es";
import { useSettings } from "../store/settings";

/** What the screen shows while there is nothing to play yet. */
export function IdleScreen() {
  const hasServer = useSettings((s) => s.serverUrl !== "");
  const { status, progress, manifest } = usePlayer();

  let message: string = t.player.waiting;
  if (!hasServer) message = t.player.noServer;
  else if (progress) message = fmt(t.player.downloading, { done: progress.done, total: progress.total });
  else if (status === "offline") message = t.player.offline;
  else if (manifest && status === "online") message = t.player.empty;

  return (
    <div className="fixed inset-0 grid place-items-center bg-black text-white">
      <div className="flex flex-col items-center gap-4 px-6 text-center">
        {status === "syncing" || progress ? <Spinner size="lg" /> : null}
        <p className="text-xl font-medium opacity-80">{message}</p>
      </div>
    </div>
  );
}
