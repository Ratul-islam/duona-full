import { create } from "zustand";
import { isAuthRejection, setSessionExpiredHandler } from "../api/client";
import { tokenStorage } from "../lib/tokenStorage";
import { authService } from "./auth.service";
import type { AuthUser } from "./auth.types";
import { signOutOfGoogle } from "./google";

type AuthState = {
  isBooting: boolean;
  isAuthed: boolean;
  // Null while signed out, and also when signed in but the profile couldn't be loaded (offline at launch).
  user: AuthUser | null;

  bootstrap: () => Promise<void>;
  login: (email: string, password: string) => Promise<void>;
  googleLogin: (idToken: string) => Promise<void>;
  logout: () => Promise<void>;
  logoutEverywhere: () => Promise<void>;
  /** Replaces the cached profile, e.g. after an edit. */
  setUser: (user: AuthUser) => void;
  /** Reloads the profile from the server. */
  refreshUser: () => Promise<AuthUser>;
};

export const useAuthStore = create<AuthState>((set) => ({
  isBooting: true,
  isAuthed: false,
  user: null,

  bootstrap: async () => {
    set({ isBooting: true });

    if (!(await tokenStorage.getRefresh())) {
      set({ isBooting: false, isAuthed: false, user: null });
      return;
    }

    try {
      const user = await authService.me();
      set({ isBooting: false, isAuthed: true, user });
    } catch (error) {
      if (isAuthRejection(error)) {
        await tokenStorage.clear();
        set({ isBooting: false, isAuthed: false, user: null });
      } else {
        // Offline or the server is down: keep the session instead of signing the user out.
        set({ isBooting: false, isAuthed: true, user: null });
      }
    }
  },

  login: async (email, password) => {
    await authService.login({ email, password });
    const user = await authService.me();
    set({ isAuthed: true, user });
  },

  googleLogin: async (idToken: string) => {
    await authService.googleAuth({ idToken });
    const user = await authService.me();
    set({ isAuthed: true, user });
  },

  logout: async () => {
    const refreshToken = await tokenStorage.getRefresh();
    // Sign out locally first so the UI never waits on the network.
    await tokenStorage.clear();
    set({ isAuthed: false, user: null, isBooting: false });
    await Promise.allSettled([refreshToken ? authService.revokeSession(refreshToken) : null, signOutOfGoogle()]);
  },

  logoutEverywhere: async () => {
    // Needs a live session, so the server call comes first; if it fails the user stays signed in and sees the error.
    await authService.revokeAllSessions();
    await tokenStorage.clear();
    set({ isAuthed: false, user: null, isBooting: false });
    await signOutOfGoogle();
  },

  setUser: (user) => set({ user }),

  refreshUser: async () => {
    const user = await authService.me();
    set({ user });
    return user;
  },
}));

// A refresh the server rejected (revoked, reused, expired) ends the session everywhere in the app.
setSessionExpiredHandler(() => {
  useAuthStore.setState({ isAuthed: false, user: null, isBooting: false });
});
