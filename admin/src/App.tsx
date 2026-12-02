import { useSyncExternalStore } from "react";
import { ToastProvider } from "@heroui/react";
import { Shell } from "./components/Shell";
import { LoginPage } from "./pages/LoginPage";
import { hasSession, useSession } from "./store/session";

export default function App() {
  const signedIn = useSession(hasSession);
  // Re-evaluate expiry when the tab regains focus, so an expired session shows the login instead of failing calls.
  useSyncExternalStore(
    (cb) => {
      document.addEventListener("visibilitychange", cb);
      return () => document.removeEventListener("visibilitychange", cb);
    },
    () => document.visibilityState,
  );
  return (
    <>
      {signedIn ? <Shell /> : <LoginPage />}
      {/* Top, so the toasts never cover the bottom tabs on a phone. */}
      <ToastProvider placement="top end" />
    </>
  );
}
