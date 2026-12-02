import { fmt, t } from "../i18n/es";
import { usePlayer } from "../store/player";
import { useSettings } from "../store/settings";
import { Screensaver } from "./Screensaver";

/** What the screen shows while there is nothing to play yet: the screensaver, with the reason in small text. */
export function IdleScreen() {
  const hasServer = useSettings((s) => s.serverUrl !== "");
  const { status, progress, manifest } = usePlayer();

  let message: string = t.player.waiting;
  if (!hasServer) message = t.player.noServer;
  else if (progress) message = fmt(t.player.downloading, { done: progress.done, total: progress.total });
  else if (status === "offline") message = t.player.offline;
  else if (manifest && status === "online") message = t.player.empty;

  return <Screensaver message={message} busy={status === "syncing" || progress !== null} />;
}
