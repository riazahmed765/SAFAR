import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Text, StyleSheet } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAuth } from '../src/auth/AuthProvider';
import { getMyDriverApplication } from '../src/auth/driver-service';
import { supabase } from '../src/auth/supabase';
import type { DriverApplication } from '../src/auth/types';
import AdminVerificationScreen from '../src/components/AdminVerificationScreen';
import AuthScreen, { type AccountRole } from '../src/components/AuthScreen';
import DriverApplicationScreen from '../src/components/DriverApplicationScreen';
import AccountSecurityScreen from '../src/components/AccountSecurityScreen';
import UnifiedSafarScreen from '../src/components/UnifiedSafarScreen';

type Page = 'home' | 'driver' | 'admin' | 'security' | 'profile' | 'dashboard';

export default function HomeScreen() {
  return <ExistingSafarHomeScreen />;
}

function ExistingSafarHomeScreen() {
  const { session, profile, isConfigured, isLoading, profileError, refreshProfile } = useAuth();
  const [page, setPage] = useState<Page>('home');
  const [selectedRole, setSelectedRole] = useState<AccountRole>('passenger');
  const [rolePreferenceReady, setRolePreferenceReady] = useState(false);
  const [application, setApplication] = useState<DriverApplication | null>(null);
  const [applicationLoading, setApplicationLoading] = useState(false);
  const [applicationError, setApplicationError] = useState('');
  const [applicationRequest, setApplicationRequest] = useState(0);

  useEffect(() => {
    let active = true;
    void AsyncStorage.getItem('safar.entry-role')
      .then((value) => {
        if (active && (value === 'passenger' || value === 'driver')) setSelectedRole(value);
      })
      .catch(() => undefined)
      .finally(() => { if (active) setRolePreferenceReady(true); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!session) {
      setApplication(null);
      setApplicationLoading(false);
      setApplicationError('');
      return;
    }
    let active = true;
    setApplicationLoading(true);
    setApplicationError('');
    void getMyDriverApplication(session.user.id)
      .then((next) => { if (active) setApplication(next); })
      .catch((reason) => { if (active) setApplicationError(reason instanceof Error ? reason.message : 'Could not load driver status.'); })
      .finally(() => { if (active) setApplicationLoading(false); });
    return () => { active = false; };
  }, [session?.user.id, applicationRequest]);

  if (!rolePreferenceReady || (isLoading && !profile)) {
    return <SafeAreaView style={styles.loadingScreen}><ActivityIndicator color="#147858" /><Text style={styles.loadingText}>Opening SAFAR…</Text></SafeAreaView>;
  }
  if (!isConfigured || !session) return <AuthScreen selectedRole={selectedRole} onSelectRole={(role) => {
    setSelectedRole(role);
    void AsyncStorage.setItem('safar.entry-role', role).catch(() => undefined);
  }} />;
  if (applicationLoading) {
    return <SafeAreaView style={styles.loadingScreen}><ActivityIndicator color="#147858" /><Text style={styles.loadingText}>Opening SAFAR…</Text></SafeAreaView>;
  }

  if (page === 'driver') {
    return <DriverApplicationScreen
      userId={session.user.id}
      profile={profile}
      onBack={() => { setPage('home'); setApplicationRequest((value) => value + 1); }}
      onProfileUpdated={() => { void refreshProfile(); setApplicationRequest((value) => value + 1); }}
    />;
  }
  if (page === 'admin') {
    return <AdminVerificationScreen profile={profile} onBack={() => { setPage('home'); setApplicationRequest((value) => value + 1); }} />;
  }
  if (page === 'security') {
    return <AccountSecurityScreen email={session.user.email ?? ''} onBack={() => setPage('home')} />;
  }
  return <UnifiedSafarScreen application={application} applicationError={applicationError} initialTab={page==='profile'?'profile':page==='dashboard'?'dashboard':'map'} onOpenDriver={()=>setPage('driver')} onOpenAdmin={()=>setPage('admin')} onOpenSecurity={()=>setPage('security')}/>;

}

const styles = StyleSheet.create({
  loadingScreen: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, backgroundColor: '#F4F5EF' },
  loadingText: { color: '#718074', fontSize: 12 },
});
