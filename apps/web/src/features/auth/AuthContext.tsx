import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import {
  ApiError,
  fetchMe,
  loginWithCredentials,
  registerAccount,
  setUnauthorizedHandler,
  updateMyPreferences,
  type BuyerPreferences,
  type Role,
  type UserProfile,
} from "../../lib/api";

const SESSION_KEY = "veritas_session_token";
const ADMIN_VIEW_KEY = "veritas_admin_view_mode";

export type AdminViewMode = "admin" | "buyer" | "seller";

interface AuthState {
  token: string | null;
  profile: UserProfile | null;
  loading: boolean;
  error: string | null;
  isRealAdmin: boolean;
  adminViewMode: AdminViewMode;
  effectiveRole: "buyer" | "seller" | "admin";
  setAdminViewMode: (mode: AdminViewMode) => void;
  signIn: (email: string, password: string) => Promise<UserProfile | null>;
  register: (payload: {
    email: string;
    password: string;
    display_name: string;
    role: "buyer" | "seller";
    address?: string;
    occupation?: string;
    annual_salary_usd?: number;
    terms_accepted?: boolean;
    e_signature?: string;
    preferences?: BuyerPreferences;
  }) => Promise<UserProfile | null>;
  savePreferences: (preferences: BuyerPreferences) => Promise<UserProfile | null>;
  signOut: () => void;
  hasRole: (role: Role) => boolean;
}

const AuthContext = createContext<AuthState | null>(null);

/**
 * Tab-scoped sessionStorage keeps the short-lived access token across page
 * refreshes and re-verifies it via GET /api/v1/me on mount.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(() => sessionStorage.getItem(SESSION_KEY));
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState<boolean>(() => Boolean(sessionStorage.getItem(SESSION_KEY)));
  const [error, setError] = useState<string | null>(null);
  const [adminViewMode, setAdminViewModeState] = useState<AdminViewMode>(() => {
    const saved = sessionStorage.getItem(ADMIN_VIEW_KEY);
    return saved === "buyer" || saved === "seller" || saved === "admin" ? saved : "admin";
  });

  const isRealAdmin = Boolean(profile?.roles.includes("admin"));

  const setAdminViewMode = useCallback((mode: AdminViewMode) => {
    sessionStorage.setItem(ADMIN_VIEW_KEY, mode);
    setAdminViewModeState(mode);
  }, []);

  useEffect(() => {
    const saved = sessionStorage.getItem(SESSION_KEY);
    if (!saved) {
      setLoading(false);
      return;
    }
    let active = true;
    const verifySavedSession = async () => {
      try {
        const loaded = await fetchMe(saved);
        if (active) {
          setToken(saved);
          setProfile(loaded);
        }
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          sessionStorage.removeItem(SESSION_KEY);
          if (active) {
            setToken(null);
            setProfile(null);
          }
          return;
        }
        // Retry once on transient network / 5xx errors instead of signing out immediately
        await new Promise((resolve) => setTimeout(resolve, 800));
        if (!active) return;
        try {
          const loaded = await fetchMe(saved);
          if (active) {
            setToken(saved);
            setProfile(loaded);
          }
        } catch (retryErr) {
          if (retryErr instanceof ApiError && retryErr.status === 401) {
            sessionStorage.removeItem(SESSION_KEY);
            if (active) {
              setToken(null);
              setProfile(null);
            }
          } else if (active) {
            setError("Unable to verify session right now. Please refresh in a moment.");
          }
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    void verifySavedSession();
    return () => {
      active = false;
    };
  }, []);

  const signIn = useCallback(async (email: string, password: string): Promise<UserProfile | null> => {
    setLoading(true);
    setError(null);
    try {
      const res = await loginWithCredentials(email, password);
      sessionStorage.setItem(SESSION_KEY, res.access_token);
      setToken(res.access_token);
      setProfile(res.profile);
      return res.profile;
    } catch (err) {
      sessionStorage.removeItem(SESSION_KEY);
      setToken(null);
      setProfile(null);
      setError(err instanceof Error ? err.message : "Authentication failed.");
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  const register = useCallback(
    async (payload: {
      email: string;
      password: string;
      display_name: string;
      role: "buyer" | "seller";
      address?: string;
      occupation?: string;
      annual_salary_usd?: number;
      terms_accepted?: boolean;
      e_signature?: string;
      preferences?: BuyerPreferences;
    }): Promise<UserProfile | null> => {
      setLoading(true);
      setError(null);
      try {
        const res = await registerAccount(payload);
        sessionStorage.setItem(SESSION_KEY, res.access_token);
        setToken(res.access_token);
        setProfile(res.profile);
        return res.profile;
      } catch (err) {
        sessionStorage.removeItem(SESSION_KEY);
        setToken(null);
        setProfile(null);
        setError(err instanceof Error ? err.message : "Registration failed.");
        return null;
      } finally {
        setLoading(false);
      }
    },
    []
  );

  const savePreferences = useCallback(
    async (preferences: BuyerPreferences): Promise<UserProfile | null> => {
      if (!token) return null;
      const updated = await updateMyPreferences(token, preferences);
      setProfile(updated);
      return updated;
    },
    [token]
  );

  const signOut = useCallback(() => {
    sessionStorage.removeItem(SESSION_KEY);
    sessionStorage.removeItem(ADMIN_VIEW_KEY);
    setAdminViewModeState("admin");
    setToken(null);
    setProfile(null);
    setError(null);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler((failedToken) => {
      const current = sessionStorage.getItem(SESSION_KEY);
      if (failedToken && current && failedToken !== current) {
        return;
      }
      sessionStorage.removeItem(SESSION_KEY);
      setToken(null);
      setProfile(null);
      setError("Session expired or invalid. Please sign in again.");
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  const hasRole = useCallback(
    (role: Role) => Boolean(profile?.roles.includes(role)),
    [profile]
  );

  const effectiveRole: "buyer" | "seller" | "admin" = isRealAdmin
    ? adminViewMode
    : profile?.roles.includes("seller")
      ? "seller"
      : "buyer";

  return (
    <AuthContext.Provider
      value={{
        token,
        profile,
        loading,
        error,
        isRealAdmin,
        adminViewMode,
        effectiveRole,
        setAdminViewMode,
        signIn,
        register,
        savePreferences,
        signOut,
        hasRole,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used inside AuthProvider");
  }
  return ctx;
}
