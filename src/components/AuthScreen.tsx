import React, { useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { signInWithGoogle } from '../auth/google-sign-in';
import { authConfigured, supabase } from '../auth/supabase';
import SafarLogo from './SafarLogo';

type Mode = 'sign-in' | 'sign-up';
export type AccountRole = 'passenger' | 'driver';

export default function AuthScreen({ selectedRole, onSelectRole,onPhoneSignIn }: { selectedRole: AccountRole; onSelectRole: (role: AccountRole) => void;onPhoneSignIn?:()=>void }) {
  const [mode, setMode] = useState<Mode>('sign-in');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function submitEmail() {
    setError('');
    setMessage('');
    if (!supabase) {
      setError('SAFAR login is not connected yet. Add the new SAFAR Supabase settings to .env.');
      return;
    }
    if (!email.trim() || password.length < 8) {
      setError('Enter your email and a password with at least 8 characters.');
      return;
    }
    if (mode === 'sign-up' && fullName.trim().length < 2) {
      setError('Enter your full name to create your SAFAR account.');
      return;
    }

    setBusy(true);
    try {
      if (mode === 'sign-up') {
        const { data, error: signUpError } = await supabase.auth.signUp({
          email: email.trim().toLowerCase(),
          password,
          options: { data: { full_name: fullName.trim(), safar_role: selectedRole } },
        });
        if (signUpError) throw signUpError;
        if (!data.session) {
          setMessage('Account created. Check your email to confirm it, then sign in.');
        }
      } else {
        const { error: signInError } = await supabase.auth.signInWithPassword({
          email: email.trim().toLowerCase(),
          password,
        });
        if (signInError) throw signInError;
      }
    } catch (authError) {
      setError(authError instanceof Error ? authError.message : 'Could not complete sign-in.');
    } finally {
      setBusy(false);
    }
  }

  async function submitGoogle() {
    setError('');
    setMessage('');
    if (!authConfigured) {
      setError('Google sign-in needs the separate SAFAR Supabase project and Google OAuth setup.');
      return;
    }
    setBusy(true);
    try {
      const result = await signInWithGoogle();
      if (result === 'cancelled') setMessage('Google sign-in was cancelled.');
      if (result === 'redirecting') setMessage('Continue with Google in the browser window.');
    } catch (authError) {
      setError(authError instanceof Error ? authError.message : 'Could not sign in with Google.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
          <View style={styles.brandRow}>
            <SafarLogo size={64}/>
            <View><Text style={styles.brand}>SAFAR</Text><Text style={styles.tagline}>Your road, your fare.</Text></View>
          </View>

          <View style={styles.card}>
            <Text style={styles.eyebrow}>CONTINUE AS</Text>
            <View style={styles.rolePicker}>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: selectedRole === 'passenger' }}
                style={[styles.roleOption, selectedRole === 'passenger' && styles.roleOptionSelected]}
                onPress={() => { onSelectRole('passenger'); setError(''); setMessage(''); }}
              >
                <Text style={styles.roleIcon}>🚕</Text>
                <View style={styles.roleCopy}>
                  <Text style={[styles.roleTitle, selectedRole === 'passenger' && styles.roleTitleSelected]}>Passenger</Text>
                  <Text style={styles.roleDescription}>Book a ride</Text>
                </View>
                <View style={[styles.roleIndicator, selectedRole === 'passenger' && styles.roleIndicatorSelected]} />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: selectedRole === 'driver' }}
                style={[styles.roleOption, selectedRole === 'driver' && styles.roleOptionSelected]}
                onPress={() => { onSelectRole('driver'); setError(''); setMessage(''); }}
              >
                <Text style={styles.roleIcon}>🚘</Text>
                <View style={styles.roleCopy}>
                  <Text style={[styles.roleTitle, selectedRole === 'driver' && styles.roleTitleSelected]}>Driver</Text>
                  <Text style={styles.roleDescription}>Get ride requests</Text>
                </View>
                <View style={[styles.roleIndicator, selectedRole === 'driver' && styles.roleIndicatorSelected]} />
              </Pressable>
            </View>
            <Text style={styles.eyebrow}>SAFAR ACCOUNT</Text>
            <Text style={styles.title}>{mode === 'sign-in' ? 'Welcome back' : 'Create your account'}</Text>
            <Text style={styles.subtitle}>{selectedRole === 'passenger'
              ? 'Sign in to request a SAFAR ride.'
              : 'Sign in to drive with SAFAR. Driver accounts need verification before receiving rides.'}</Text>

            <Pressable style={[styles.googleButton, busy && styles.disabled]} onPress={() => void submitGoogle()} disabled={busy}>
              {busy ? <ActivityIndicator color="#234535" /> : <Text style={styles.googleG}>G</Text>}
              <Text style={styles.googleText}>Continue with Google</Text>
            </Pressable>

            <View style={styles.dividerRow}><View style={styles.divider} /><Text style={styles.dividerText}>OR WITH EMAIL</Text><View style={styles.divider} /></View>

            {mode === 'sign-up' ? (
              <Field label="FULL NAME" value={fullName} onChangeText={setFullName} placeholder="Your name" autoCapitalize="words" />
            ) : null}
            <Field label="EMAIL" value={email} onChangeText={setEmail} placeholder="you@example.com" keyboardType="email-address" autoCapitalize="none" autoComplete="email" />
            <Field label="PASSWORD" value={password} onChangeText={setPassword} placeholder="At least 8 characters" secureTextEntry autoCapitalize="none" />

            {error ? <Text style={styles.error}>{error}</Text> : null}
            {message ? <Text style={styles.message}>{message}</Text> : null}

            <Pressable style={[styles.primaryButton, (busy || !authConfigured) && styles.disabled]} onPress={() => void submitEmail()} disabled={busy || !authConfigured}>
              {busy ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.primaryText}>{mode === 'sign-in' ? 'Sign in' : 'Create SAFAR account'}</Text>}
            </Pressable>

            <Pressable style={styles.modeSwitch} onPress={() => { setMode(mode === 'sign-in' ? 'sign-up' : 'sign-in'); setError(''); setMessage(''); }}>
              <Text style={styles.modeText}>{mode === 'sign-in' ? 'New to SAFAR? ' : 'Already have an account? '}<Text style={styles.modeLink}>{mode === 'sign-in' ? 'Sign up' : 'Sign in'}</Text></Text>
            </Pressable>
            {onPhoneSignIn ? <Pressable style={styles.modeSwitch} onPress={onPhoneSignIn}>
              <Text style={styles.modeLink}>Continue with phone number →</Text>
            </Pressable> : null}
          </View>

          {!authConfigured ? (
            <View style={styles.setupNotice}>
              <Text style={styles.setupTitle}>Authentication setup needed</Text>
              <Text style={styles.setupText}>Login is ready in the app, but accounts are not stored locally. Connect SAFAR to its own Supabase project and configure Google OAuth to enable real sign-in.</Text>
            </View>
          ) : null}

          <Text style={styles.privacy}>New accounts can request driver verification by submitting identity and vehicle details. Driver mode stays locked until a SAFAR admin approves the application.</Text>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function Field(props: React.ComponentProps<typeof TextInput> & { label: string }) {
  const { label, ...inputProps } = props;
  return (
    <View style={styles.fieldWrap}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput {...inputProps} style={styles.input} placeholderTextColor="#9BA49B" autoCorrect={false} />
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#F4F5EF' },
  flex: { flex: 1 },
  page: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: 22, gap: 18 },
  brandRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 11, marginBottom: 2 },
  brandMark: { width: 44, height: 44, borderRadius: 15, backgroundColor: '#15775B', alignItems: 'center', justifyContent: 'center' },
  brandMarkText: { color: '#FFFFFF', fontSize: 26, fontWeight: '900', fontStyle: 'italic' },
  brand: { color: '#17352A', fontSize: 20, fontWeight: '900', letterSpacing: 2.8 },
  tagline: { marginTop: 2, color: '#7C887E', fontSize: 11 },
  card: { width: '100%', maxWidth: 720, padding: 21, borderRadius: 22, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E8ECE5' },
  eyebrow: { color: '#698474', fontSize: 9, fontWeight: '900', letterSpacing: 1.2 },
  rolePicker: { flexDirection: 'row', gap: 10, marginTop: 10, marginBottom: 20 },
  roleOption: { flex: 1, minHeight: 77, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, borderRadius: 13, borderWidth: 1, borderColor: '#E4E9E1', backgroundColor: '#FBFCF9' },
  roleOptionSelected: { borderColor: '#77AA8D', backgroundColor: '#EAF3EC' },
  roleIcon: { fontSize: 22 },
  roleCopy: { flex: 1 },
  roleTitle: { color: '#5C6F61', fontSize: 12, fontWeight: '800' },
  roleTitleSelected: { color: '#1F6345' },
  roleDescription: { marginTop: 3, color: '#89958A', fontSize: 9 },
  roleIndicator: { width: 13, height: 13, borderRadius: 7, borderWidth: 1.5, borderColor: '#C6D0C6' },
  roleIndicatorSelected: { borderWidth: 4, borderColor: '#17815F', backgroundColor: '#FFFFFF' },
  title: { marginTop: 6, color: '#193528', fontSize: 24, fontWeight: '800' },
  subtitle: { marginTop: 5, color: '#7F8B80', fontSize: 12, lineHeight: 18 },
  googleButton: { minHeight: 49, marginTop: 19, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, borderRadius: 12, borderWidth: 1, borderColor: '#DDE3DB', backgroundColor: '#FFFFFF' },
  googleG: { color: '#4285F4', fontSize: 18, fontWeight: '900' },
  googleText: { color: '#293B30', fontSize: 13, fontWeight: '700' },
  dividerRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginVertical: 17 },
  divider: { flex: 1, height: 1, backgroundColor: '#E9EDE7' },
  dividerText: { color: '#9AA399', fontSize: 8, fontWeight: '800', letterSpacing: 1 },
  fieldWrap: { marginBottom: 13 },
  fieldLabel: { marginBottom: 6, color: '#77857A', fontSize: 9, fontWeight: '800', letterSpacing: 0.8 },
  input: { minHeight: 46, paddingHorizontal: 12, borderWidth: 1, borderColor: '#E4E9E1', borderRadius: 11, color: '#243A2E', fontSize: 13, backgroundColor: '#FBFCF9' },
  primaryButton: { minHeight: 48, alignItems: 'center', justifyContent: 'center', marginTop: 1, borderRadius: 12, backgroundColor: '#147858' },
  primaryText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },
  disabled: { opacity: 0.55 },
  modeSwitch: { alignItems: 'center', marginTop: 16, paddingVertical: 4 },
  modeText: { color: '#748176', fontSize: 12 },
  modeLink: { color: '#15775B', fontWeight: '800' },
  error: { marginBottom: 12, color: '#A63737', fontSize: 11, lineHeight: 16 },
  message: { marginBottom: 12, color: '#276446', fontSize: 11, lineHeight: 16 },
  setupNotice: { width: '100%', maxWidth: 720, padding: 15, borderRadius: 14, backgroundColor: '#E8EEE6', borderWidth: 1, borderColor: '#DFE7DE' },
  setupTitle: { color: '#31483A', fontSize: 12, fontWeight: '800' },
  setupText: { marginTop: 4, color: '#718074', fontSize: 11, lineHeight: 16 },
  privacy: { width: '100%', maxWidth: 720, textAlign: 'center', color: '#929D92', fontSize: 10, lineHeight: 15, paddingHorizontal: 12 },
});
