import { getMyProfile, type Profile } from '@workforce/api';
import type { Session } from '@supabase/supabase-js';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { biometricOn, unlockWithBiometrics } from './biometric';
import { forgetPhone } from './push';
import { supabase } from './supabase';

type Auth = {
  ready: boolean;
  session: Session | null;
  profile: Profile | null;
  locked: boolean;
  unlock: (prompt: string) => Promise<boolean>;
  refreshProfile: () => Promise<void>;
  signOut: () => Promise<void>;
};

const Ctx = createContext<Auth | null>(null);

export function useAuth(): Auth {
  const a = useContext(Ctx);
  if (!a) throw new Error('useAuth outside AuthProvider');
  return a;
}

/** Lock again after the app has been in the background this long. */
const RELOCK_MS = 5 * 60 * 1000;

export function AuthProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [locked, setLocked] = useState(false);
  const backgroundAt = useRef<number | null>(null);

  const refreshProfile = useCallback(async () => {
    setProfile(await getMyProfile(supabase()).catch(() => null));
  }, []);

  useEffect(() => {
    const db = supabase();
    db.auth.getSession().then(async ({ data }) => {
      setSession(data.session);
      if (data.session) {
        setLocked(await biometricOn());
        await refreshProfile();
      }
      setReady(true);
    });
    const { data: sub } = db.auth.onAuthStateChange((_e, s) => {
      setSession(s);
      if (s) refreshProfile();
      else setProfile(null);
    });
    const app = AppState.addEventListener('change', async (state) => {
      if (state === 'background') backgroundAt.current = Date.now();
      if (state === 'active' && backgroundAt.current && Date.now() - backgroundAt.current > RELOCK_MS && (await biometricOn())) {
        setLocked(true);
      }
    });
    return () => {
      sub.subscription.unsubscribe();
      app.remove();
    };
  }, [refreshProfile]);

  const unlock = useCallback(async (prompt: string) => {
    const ok = await unlockWithBiometrics(prompt);
    if (ok) setLocked(false);
    return ok;
  }, []);

  const signOut = useCallback(async () => {
    await forgetPhone().catch(() => {});
    await supabase().auth.signOut();
    setLocked(false);
  }, []);

  return <Ctx.Provider value={{ ready, session, profile, locked, unlock, refreshProfile, signOut }}>{children}</Ctx.Provider>;
}
