import { AppState, Platform } from 'react-native';
import type { Session } from '@supabase/supabase-js';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { authConfigured, supabase } from './supabase';
import type { SafarProfile } from './types';
import {bridgeAdminSession} from './admin-panel';
import {contactProfile} from '../lib/profile-contact';

type AuthContextValue = {
  session: Session | null;
  profile: SafarProfile | null;
  isConfigured: boolean;
  isLoading: boolean;
  profileError: string;
  refreshProfile: () => void;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: React.PropsWithChildren) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<SafarProfile | null>(null);
  const [authReady, setAuthReady] = useState(!authConfigured);
  const [profileReady, setProfileReady] = useState(!authConfigured);
  const [profileError, setProfileError] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    const client = supabase;
    if (!client || Platform.OS === 'web') return;

    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void client.auth.startAutoRefresh();
      else void client.auth.stopAutoRefresh();
    });
    if (AppState.currentState === 'active') void client.auth.startAutoRefresh();
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (!supabase) {
      setAuthReady(true);
      setProfileReady(true);
      return;
    }

    let active = true;
    const { data: listener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
    });

    void supabase.auth.getSession().then(({ data, error }) => {
      if (!active) return;
      if (error) setProfileError(error.message);
      setSession(data.session);
      setAuthReady(true);
    });

    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, []);

  const userId = session?.user.id;
  useEffect(() => {
    const client = supabase;
    if (!client || !authReady) return;
    if (!userId) {
      setProfile(null);
      setProfileError('');
      setProfileReady(true);
      return;
    }

    let active = true;
    setProfileReady(false);
    void client
      .from('profiles')
      .select('id, full_name, phone, is_admin')
      .eq('id', userId)
      .maybeSingle()
      .then(({ data, error }) => {
        if (!active) return;
        setProfile((data as SafarProfile | null) ?? null);
        setProfileError(error?.message ?? '');
        setProfileReady(true);
      });

    return () => {
      active = false;
    };
  }, [userId, authReady, refreshKey]);

  const refreshProfile = useCallback(() => setRefreshKey((value) => value + 1), []);
  useEffect(()=>{if(profile?.is_admin&&session?.access_token)void bridgeAdminSession(session.access_token).catch(()=>{});},[profile?.is_admin,session?.access_token]);
  const value = useMemo<AuthContextValue>(() => ({
    session,
    profile:session?contactProfile(session.user,profile):null,
    isConfigured: authConfigured,
    isLoading: !authReady || !profileReady,
    profileError,
    refreshProfile,
  }), [session, profile, authReady, profileReady, profileError, refreshProfile]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside AuthProvider');
  return context;
}
