import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";

import * as api from "@/lib/api";

const PROBLEMS: Record<string, string> = {
  expired: "The sign-in took too long or was started in another tab. Try again.",
  failed: "GitHub did not complete the sign-in. Try again in a minute.",
};

interface SessionValue {
  /** False until the server has answered, or has failed to. */
  ready: boolean;
  /** The server has a GitHub app to sign in with. */
  canSignIn: boolean;
  user: { login: string } | null;
  signIn: () => Promise<void>;
  signOut: () => Promise<void>;
  deleteAccount: () => Promise<void>;
}

const signedOut = { ready: true, canSignIn: false, user: null };
const nothing = async () => {};

const SessionContext = createContext<SessionValue>({
  ...signedOut, signIn: nothing, signOut: nothing, deleteAccount: nothing });

export function SessionProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const [state, setState] = useState<Pick<SessionValue, "ready" | "canSignIn" | "user">>({ ...signedOut, ready: false });
  const [params, setParams] = useSearchParams();
  const problem = params.get("sign-in");

  useEffect(() => {
    api.getSession().then(
      ({ sign_in, user }) => setState({ ready: true, canSignIn: sign_in, user }),
      // The site works without an account, so this is not worth a message.
      () => setState(signedOut));
  }, []);

  useEffect(() => {
    if (problem === null) return;
    if (PROBLEMS[problem]) toast.error(PROBLEMS[problem], { id: "sign-in", duration: 10_000 });
    setParams((old) => { old.delete("sign-in"); return old; }, { replace: true });
  }, [problem, setParams]);

  const signIn = useCallback(async () => {
    const { pathname, search, hash } = window.location;
    window.location.assign(await api.startSignIn(pathname + search + hash));
  }, []);

  const leave = useCallback(() => {
    setState((old) => ({ ...old, user: null }));
    navigate("/");
  }, [navigate]);

  const value = useMemo(() => ({
    ...state,
    signIn,
    signOut: () => api.signOut().then(leave),
    deleteAccount: () => api.deleteAccount().then(leave),
  }), [state, signIn, leave]);

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export const useSession = () => useContext(SessionContext);
