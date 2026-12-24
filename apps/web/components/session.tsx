'use client';
import { createContext, useContext, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { getMyProfile, needsSecondStep, type Profile } from '@workforce/api';
import type { Role } from '@workforce/validation';
import { SkyPage } from '@/components/sky-page';
import { supabase } from '@/lib/supabase';

const Ctx = createContext<Profile | null>(null);

export function useProfile(): Profile {
  const p = useContext(Ctx);
  if (!p) throw new Error('useProfile outside SessionGate');
  return p;
}

export function can(p: Profile, ...roles: Role[]) {
  return roles.includes(p.role);
}

/** Loads the login, sends staff to the two-step page when needed, keeps employees out. */
export function SessionGate({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const db = supabase();
      const p = await getMyProfile(db).catch(() => null);
      if (!p) return router.replace('/login');
      if (!p.active) return setProblem('Your login is switched off. Ask the owner.');
      if (p.role === 'employee') return setProblem('This website is for office staff. Staff use the MyWorkforce app.');
      if (await needsSecondStep(db, p)) return router.replace('/mfa');
      setProfile(p);
    })();
  }, [router]);

  if (problem)
    return (
      <SkyPage>
        <div className="card narrow">
          <h2>Workforce Ops</h2>
          <p>{problem}</p>
          <button className="btn quiet" onClick={() => supabase().auth.signOut().then(() => router.replace('/login'))}>
            Log out
          </button>
        </div>
      </SkyPage>
    );
  if (!profile) return <div className="center muted">Loading</div>;
  return <Ctx.Provider value={profile}>{children}</Ctx.Provider>;
}
