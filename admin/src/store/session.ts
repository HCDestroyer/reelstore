import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { User } from "../types";

interface SessionState {
  token: string;
  expiresAt: number;
  /** Who is signed in (refreshed from the server on every load). */
  user: User | null;
  signIn: (session: { token: string; expiresAt: number; user: User }) => void;
  /** A new token for the same user, e.g. after changing the password (which ends all other sessions). */
  renew: (session: { token: string; expiresAt: number }) => void;
  setUser: (user: User) => void;
  signOut: () => void;
}

export const useSession = create<SessionState>()(
  persist(
    (set) => ({
      token: "",
      expiresAt: 0,
      user: null,
      signIn: ({ token, expiresAt, user }) => set({ token, expiresAt, user }),
      renew: ({ token, expiresAt }) => set({ token, expiresAt }),
      setUser: (user) => set({ user }),
      signOut: () => set({ token: "", expiresAt: 0, user: null }),
    }),
    { name: "reelstore:admin-session", version: 2 },
  ),
);

/** A stored session counts only while it has not expired (the server rejects it after that anyway). */
export const hasSession = (state: Pick<SessionState, "token" | "expiresAt">): boolean =>
  state.token !== "" && state.expiresAt > Date.now();
