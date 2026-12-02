import { create } from "zustand";
import { persist } from "zustand/middleware";

interface SessionState {
  token: string;
  user: string;
  expiresAt: number;
  signIn: (session: { token: string; user: string; expiresAt: number }) => void;
  signOut: () => void;
}

export const useSession = create<SessionState>()(
  persist(
    (set) => ({
      token: "",
      user: "",
      expiresAt: 0,
      signIn: ({ token, user, expiresAt }) => set({ token, user, expiresAt }),
      signOut: () => set({ token: "", user: "", expiresAt: 0 }),
    }),
    { name: "reelstore:admin-session", version: 1 },
  ),
);

/** A stored session counts only while it has not expired (the server rejects it after that anyway). */
export const hasSession = (state: Pick<SessionState, "token" | "expiresAt">): boolean =>
  state.token !== "" && state.expiresAt > Date.now();
