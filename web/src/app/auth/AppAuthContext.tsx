/**
 * Auth state for the marketplace web app (creator + business surfaces).
 *
 * This is a thin React shell over `src/app/api/auth.ts`: the API functions own
 * the network contract and token persistence; this context owns the in-memory
 * `user` + `status` that components render from, and the bootstrap that restores
 * a session on load.
 *
 * It is independent of the admin `AuthContext` (`src/context/AuthContext.tsx`)
 * on purpose — different accounts, different token namespace, same browser.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

import { clearSession, getAccessToken, getRefreshToken, isImpersonating, onSessionChange, readStoredUser, writeStoredUser } from '../lib/apiClient';
import * as authApi from '../api/auth';
import { track, toRole } from '../../lib/analytics';
import type { AuthUser, Identifier, RegisterInput, SocialAuthResult } from '../api/auth';
import { claimShareSignup } from '../api/opportunityShare';
import { takeShareReceipt } from '../lib/shareContext';
import { resetSavedEvents } from '../lib/useSavedEvents';

type Status = 'loading' | 'authenticated' | 'anonymous';

interface AppAuthValue {
  user: AuthUser | null;
  status: Status;
  isCreator: boolean;
  isBusiness: boolean;

  loginWithPassword: (identifier: Identifier, password: string) => Promise<AuthUser>;
  register: (
    identifier: Identifier,
    input: RegisterInput,
  ) => Promise<{ channel: 'email' | 'phone'; email?: string; phone?: string }>;
  verifyOtp: (identifier: Identifier, code: string) => Promise<AuthUser>;
  resendOtp: (identifier: Identifier) => Promise<void>;
  forgotPassword: (identifier: Identifier) => Promise<void>;
  verifyResetOtp: (identifier: Identifier, code: string) => Promise<string>;
  resetPassword: (token: string, newPassword: string) => Promise<void>;
  googleAuth: (accessToken: string, role?: 'CREATOR' | 'BUSINESS') => Promise<SocialAuthResult>;
  googleAuthWithCode: (code: string, redirectUri: string, role?: 'CREATOR' | 'BUSINESS') => Promise<SocialAuthResult>;
  appleAuth: (input: Parameters<typeof authApi.appleAuth>[0]) => Promise<SocialAuthResult>;
  tiktokLoginUrl: () => Promise<string>;
  tiktokAuth: (input: Parameters<typeof authApi.tiktokAuth>[0]) => Promise<SocialAuthResult>;
  logout: () => Promise<void>;

  /** Adopt a freshly-authenticated user (e.g. after social role-completion). */
  adoptSession: (user: AuthUser) => void;
  /** Flips `isOnboarded` locally once onboarding's final step completes. */
  markOnboarded: () => void;
  /** Patches fields on the in-memory user (e.g. `name` right after onboarding sets it). */
  updateUser: (patch: Partial<AuthUser>) => void;
}

const AppAuthContext = createContext<AppAuthValue | null>(null);

// Social sign-in: a pending role choice = sign-up started; a brand-new
// account = sign-up completed. Returning users log nothing.
function trackSocial(res: SocialAuthResult, method: 'google' | 'apple' | 'tiktok') {
  if (res.needsRole) track('sign_up_start', { method });
  else if (res.isNewUser) track('sign_up', { role: toRole(res.user.role), method });
}

export function AppAuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [status, setStatus] = useState<Status>('loading');

  useEffect(() => {
    // A per-run `cancelled` flag is all the StrictMode safety we need: in dev
    // React runs this effect twice, but run #2 gets its own fresh flag and its
    // `.then` fires. (An earlier `useRef` "run once" guard broke this — run #2
    // bailed early, and run #1's resolution was already cancelled, so `status`
    // stuck on 'loading' forever in dev.)
    let cancelled = false;

    // Safety net: never leave the app on a full-screen spinner because session
    // restore hung (e.g. a cold-started API taking 30s+ to answer /refresh).
    // If a session is stored, assume it's still good rather than bouncing the
    // user to login just because the API was slow; restore's own result still
    // lands afterwards and corrects this if the session really is dead.
    const safety = setTimeout(() => {
      if (cancelled) return;
      const hasSession = getRefreshToken() || (isImpersonating() && getAccessToken());
      const stored = hasSession ? readStoredUser<AuthUser>() : null;
      if (stored && (stored.role === 'CREATOR' || stored.role === 'BUSINESS')) {
        setUser((u) => u ?? stored);
        setStatus((s) => (s === 'loading' ? 'authenticated' : s));
      } else {
        setStatus((s) => (s === 'loading' ? 'anonymous' : s));
      }
    }, 8000);

    authApi
      .restoreSession()
      .then((restored) => {
        if (cancelled) return;
        setUser(restored);
        setStatus(restored ? 'authenticated' : 'anonymous');
      })
      .catch(() => {
        if (cancelled) return;
        setUser(null);
        setStatus('anonymous');
      })
      .finally(() => clearTimeout(safety));

    return () => {
      cancelled = true;
      clearTimeout(safety);
    };
  }, []);

  // Keep `status` in step with the stored session when it changes outside this
  // context: a rejected refresh, a 401 with no refresh token left, or a
  // sign-out/sign-in in another tab. Flipping to 'anonymous' unmounts every
  // RequireAuth tree, so the AppShell's pollers and sockets stop and the user
  // lands on login. Before this, the UI stayed 'authenticated' over wiped
  // storage, and every protected call failed with "No token provided".
  useEffect(
    () =>
      onSessionChange((e) => {
        if (e === 'ended') {
          setUser(null);
          setStatus('anonymous');
          return;
        }
        const stored = readStoredUser<AuthUser>();
        if (stored && (stored.role === 'CREATOR' || stored.role === 'BUSINESS')) {
          setUser(stored);
          setStatus('authenticated');
        }
      }),
    [],
  );

  // Share Opportunity: once any auth path (password, OTP, Google redirect,
  // TikTok…) lands a session, hand back the click receipt from a shared link
  // opened while signed out. The server only credits it to an account created
  // after that click, so an existing account logging in is a harmless no-op.
  const userId = user?.id;
  useEffect(() => {
    if (status !== 'authenticated' || !userId) return;
    const receipt = takeShareReceipt();
    if (receipt) claimShareSignup(receipt).catch(() => {});
  }, [status, userId]);

  const adoptSession = useCallback((next: AuthUser) => {
    writeStoredUser(next);
    setUser(next);
    setStatus('authenticated');
  }, []);

  const loginWithPassword = useCallback<AppAuthValue['loginWithPassword']>(
    async (identifier, password) => {
      const next = await authApi.loginWithPassword(identifier, password);
      adoptSession(next);
      return next;
    },
    [adoptSession],
  );

  // Analytics (lib/analytics.ts): role + method only — never the identifier.
  const register = useCallback<AppAuthValue['register']>(async (identifier, input) => {
    const res = await authApi.register(identifier, input);
    track('sign_up_start', { role: toRole(input.role), method: identifier.email ? 'email' : 'phone' });
    return res;
  }, []);

  const verifyOtp = useCallback<AppAuthValue['verifyOtp']>(
    async (identifier, code) => {
      const next = await authApi.verifyOtp(identifier, code);
      adoptSession(next);
      // Signup OTP (password reset uses verifyResetOtp) → account verified.
      track('sign_up', { role: toRole(next.role), method: identifier.email ? 'email' : 'phone' });
      return next;
    },
    [adoptSession],
  );

  const googleAuth = useCallback<AppAuthValue['googleAuth']>(
    async (accessToken, role) => {
      const res = await authApi.googleAuth(accessToken, role);
      if (!res.needsRole) adoptSession(res.user);
      trackSocial(res, 'google');
      return res;
    },
    [adoptSession],
  );

  const googleAuthWithCode = useCallback<AppAuthValue['googleAuthWithCode']>(
    async (code, redirectUri, role) => {
      const res = await authApi.googleAuthWithCode(code, redirectUri, role);
      if (!res.needsRole) adoptSession(res.user);
      trackSocial(res, 'google');
      return res;
    },
    [adoptSession],
  );

  const appleAuth = useCallback<AppAuthValue['appleAuth']>(
    async (input) => {
      const res = await authApi.appleAuth(input);
      if (!res.needsRole) adoptSession(res.user);
      trackSocial(res, 'apple');
      return res;
    },
    [adoptSession],
  );

  const tiktokLoginUrl = useCallback<AppAuthValue['tiktokLoginUrl']>(
    () => authApi.tiktokLoginAuthorizeUrl(),
    [],
  );

  const tiktokAuth = useCallback<AppAuthValue['tiktokAuth']>(
    async (input) => {
      const res = await authApi.tiktokAuth(input);
      if (!res.needsRole) adoptSession(res.user);
      trackSocial(res, 'tiktok');
      return res;
    },
    [adoptSession],
  );

  const updateUser = useCallback((patch: Partial<AuthUser>) => {
    setUser((prev) => {
      if (!prev) return prev;
      const next = { ...prev, ...patch };
      writeStoredUser(next);
      return next;
    });
  }, []);

  const markOnboarded = useCallback(() => updateUser({ isOnboarded: true }), [updateUser]);

  const logout = useCallback(async () => {
    await authApi.logout();
    clearSession();
    resetSavedEvents();
    setUser(null);
    setStatus('anonymous');
  }, []);

  const value = useMemo<AppAuthValue>(
    () => ({
      user,
      status,
      isCreator: user?.role === 'CREATOR',
      isBusiness: user?.role === 'BUSINESS',
      loginWithPassword,
      register,
      verifyOtp,
      resendOtp: authApi.resendOtp,
      forgotPassword: authApi.forgotPassword,
      verifyResetOtp: authApi.verifyResetOtp,
      resetPassword: authApi.resetPassword,
      googleAuth,
      googleAuthWithCode,
      appleAuth,
      tiktokLoginUrl,
      tiktokAuth,
      logout,
      adoptSession,
      markOnboarded,
      updateUser,
    }),
    [
      user,
      status,
      loginWithPassword,
      register,
      verifyOtp,
      googleAuth,
      googleAuthWithCode,
      appleAuth,
      tiktokLoginUrl,
      tiktokAuth,
      logout,
      adoptSession,
      markOnboarded,
      updateUser,
    ],
  );

  return <AppAuthContext.Provider value={value}>{children}</AppAuthContext.Provider>;
}

export function useAppAuth(): AppAuthValue {
  const ctx = useContext(AppAuthContext);
  if (!ctx) throw new Error('useAppAuth must be used within <AppAuthProvider>');
  return ctx;
}
