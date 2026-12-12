import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { useRouter } from 'expo-router';
import * as SecureStore from 'expo-secure-store';
import RegistrationPanel from './RegistrationPanel';
import DriverWalletPanel from './DriverWalletPanel';
import AccountWorkspace from './AccountWorkspace';
import SafarLogo from './SafarLogo';
import CashRidesPanel from './CashRidesPanel';
import { type SessionClient, createSessionClient, messages, normalizePakistanPhone, resolveApiUrl, type Locale, type OtpChallenge, type PublicUser } from '@safar/shared';

const storageKey = 'safar.refresh';
const errorMessage = (error: unknown) => error instanceof Error ? error.message : 'Please check your connection and try again.';
export default function PhoneAccountScreen({emailAccessToken,email,emailFallback,sessionClient,embedded=false,initialTab='dashboard',onBack,onEmailSignIn,onEmailSignOut,initialRole='PASSENGER'}:{emailAccessToken?:string;email?:string;emailFallback?:React.ReactNode;sessionClient?:SessionClient;embedded?:boolean;initialTab?:string;onBack?:()=>void;onEmailSignIn?:()=>void;onEmailSignOut?:()=>Promise<void>;initialRole?:'PASSENGER'|'DRIVER'}={}) {
  const router = useRouter();
  const [locale, setLocale] = useState<Locale>('en');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [challenge, setChallenge] = useState<OtpChallenge | null>(null);
  const [resendAt, setResendAt] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [user, setUser] = useState<PublicUser | null>(null);
  const [busy, setBusy] = useState(false);
  const [restoring, setRestoring] = useState(true);
  const [error, setError] = useState('');
  const text = messages[locale];
  const session = useMemo(() => sessionClient || createSessionClient(
    resolveApiUrl(process.env.EXPO_PUBLIC_API_URL || 'http://localhost:4000', Platform.OS === 'web' && typeof window !== 'undefined' ? window.location.hostname : undefined),
    Platform.OS === 'web' ? 'WEB' : 'NATIVE',
    Platform.OS === 'web' ? undefined : {
      get: () => SecureStore.getItemAsync(storageKey),
      set: (token) => SecureStore.setItemAsync(storageKey, token),
      clear: () => SecureStore.deleteItemAsync(storageKey),
    },
  ), [sessionClient]);

  useEffect(() => {
    const unsubscribe = session.subscribe(setUser);
    const restore=async()=>{if(emailAccessToken){try{return await session.exchangeMember(emailAccessToken);}catch(e){if((e as {status?:number}).status!==409)throw e;}}return session.restore();};
    void restore().then((result) => { if (result) { setLocale(result.user.locale); } })
      .catch((reason) => setError(errorMessage(reason))).finally(() => setRestoring(false));
    return unsubscribe;
  }, [session,emailAccessToken]);
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, []);

  async function requestCode() {
    if (!normalizePakistanPhone(phone)) { setError('Enter a Pakistani mobile number: 03xx xxxxxxx.'); return; }
    setBusy(true); setError('');
    try {
      const next = await session.requestOtp(phone, initialRole, locale);
      setChallenge(next); setCode(''); setResendAt(Date.now() + next.resendAfter * 1000);
    } catch (reason) { setError(errorMessage(reason)); }
    finally { setBusy(false); }
  }
  async function verify() {
    if (!challenge) return;
    setBusy(true); setError('');
    try { await session.verify(challenge.challengeId, code); setChallenge(null); setCode(''); }
    catch (reason) { setError(errorMessage(reason)); }
    finally { setBusy(false); }
  }
  const countdown = Math.max(0, Math.ceil((resendAt - now) / 1000));

  // An email login already has a profile. Phone verification is needed only
  // when connecting its wallet, so keep the profile visible before linking.
  if (!restoring && !user && emailAccessToken && emailFallback) return <>{emailFallback}</>;

  return <SafeAreaProvider><SafeAreaView style={styles.safe}><StatusBar style="dark" />
    <ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
      {!embedded?<><View style={styles.header}><SafarLogo size={64}/><View style={styles.grow}><Text style={styles.brand}>SAFAR</Text><Text style={styles.tagline}>Your road, your fare.</Text></View><Pressable onPress={() => setLocale(locale === 'en' ? 'ur' : 'en')} style={styles.language}><Text>{text.language}</Text></Pressable></View>
      <View style={styles.hero}><Text style={[styles.eyebrow, locale === 'ur' && styles.rtl]}>{locale === 'ur' ? 'پاکستان کے لیے' : 'MADE FOR PAKISTAN'}</Text><Text style={[styles.title, locale === 'ur' && styles.rtl]}>{text.welcome}</Text><Text style={[styles.subtitle, locale === 'ur' && styles.rtl]}>{locale === 'ur' ? 'اپنے موبائل نمبر سے محفوظ طریقے سے سائن ان کریں۔' : 'One secure account for your everyday journeys.'}</Text></View>
      </>:null}
      {!embedded&&onBack?<Pressable onPress={onBack} style={styles.secondary}><Text style={styles.secondaryText}>← Back to my email profile</Text></Pressable>:null}
      {emailAccessToken&&email&&user?.email!==email?<View style={styles.notice}><Text style={styles.noticeTitle}>Email account: {email}</Text><Text>Verify your mobile number once to activate the wallet and account alerts. Your email remains your sign-in.</Text>{user?<Pressable disabled={busy} style={styles.primary} onPress={()=>{setBusy(true);setError('');void session.post('/v1/account/link-email',{accessToken:emailAccessToken}).then(()=>session.syncUser()).catch(e=>setError(errorMessage(e))).finally(()=>setBusy(false));}}><Text style={styles.primaryText}>Link {user.phone} to this email</Text></Pressable>:null}</View>:null}
      {restoring ? <ActivityIndicator color="#117554" size="large" /> : user ? <View style={styles.card}>
        <Text style={styles.eyebrow}>{text.verified}</Text><Text style={styles.cardTitle}>{user.fullName || (locale === 'ur' ? 'سفر میں خوش آمدید' : 'Welcome to SAFAR')}</Text><Text style={styles.phone}>{user.phone}</Text>
        <View style={styles.badges}><Text style={styles.badge}>{initialRole==='DRIVER'?'Driver':'Passenger'}</Text></View>
        {(!embedded||user.email===email)?<AccountWorkspace session={session} isDriver={user.roles.includes('DRIVER')} userId={user.id} locale={locale} initialTab={initialTab} hideTabs={embedded}/>:null}
        <Pressable disabled={busy} style={styles.secondary} onPress={() => { setBusy(true); void (async()=>{try{await session.logout();}finally{await onEmailSignOut?.();}})().catch((reason) => setError(errorMessage(reason))).finally(() => setBusy(false)); }}><Text style={styles.secondaryText}>{text.signOut}</Text></Pressable>
      </View> : <View style={styles.card}>
        <Text style={styles.eyebrow}>{initialRole==='DRIVER'?'Driver':'Passenger'} · Verify mobile number</Text>
        <Text style={styles.label}>{text.phone}</Text><TextInput accessibilityLabel={text.phone} value={phone} onChangeText={setPhone} editable={!busy && !challenge} placeholder="03xx xxxxxxx" keyboardType="phone-pad" autoComplete="tel" style={styles.input} maxLength={30} />
        {challenge ? <><Text style={styles.label}>{text.code}</Text><TextInput accessibilityLabel={text.code} value={code} onChangeText={(value) => setCode(value.replace(/\D/g, '').slice(0, 6))} keyboardType="number-pad" autoComplete="one-time-code" style={styles.input} maxLength={6} />
          {challenge.developmentCode ? <View style={styles.dev}><Text style={styles.devText}>{text.mock}</Text><Text selectable style={styles.devCode}>{challenge.developmentCode}</Text></View> : null}
          <Pressable disabled={busy || code.length !== 6} style={[styles.primary, (busy || code.length !== 6) && styles.disabled]} onPress={() => void verify()}>{busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryText}>{text.verify}</Text>}</Pressable>
          <Pressable disabled={busy || countdown > 0} style={styles.secondary} onPress={() => void requestCode()}><Text style={styles.secondaryText}>{countdown ? `${text.resend} (${countdown}s)` : text.resend}</Text></Pressable>
          <Pressable disabled={busy} onPress={() => { setChallenge(null); setCode(''); }}><Text style={styles.back}>{locale === 'ur' ? 'نمبر یا کردار تبدیل کریں' : 'Change number or role'}</Text></Pressable>
        </> : <Pressable disabled={busy} onPress={() => void requestCode()} style={[styles.primary, busy && styles.disabled]}>{busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryText}>{text.sendOtp} →</Text>}</Pressable>}
      </View>}
      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
      <Text style={styles.footer}>{locale === 'ur' ? 'آپ کا نمبر صرف محفوظ سائن ان کے لیے استعمال ہوتا ہے۔' : 'Your phone number keeps your account secure.'}</Text>
      {onEmailSignIn&&!user?<Pressable onPress={onEmailSignIn} style={styles.secondary}><Text style={styles.secondaryText}>Continue with email / Google →</Text></Pressable>:null}
    </ScrollView>
  </SafeAreaView></SafeAreaProvider>;
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#F4F5EF' }, page: { padding: 24, paddingBottom: 50, maxWidth: 1000, alignSelf: 'center', width: '100%', gap: 20 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, marginVertical: 12 }, logo: { width: 48, height: 48, borderRadius: 17, backgroundColor: '#117554', alignItems: 'center', justifyContent: 'center' }, logoText: { color: '#fff', fontSize: 30, fontWeight: '900', fontStyle: 'italic' }, grow: { flex: 1 }, brand: { color: '#183A2C', fontWeight: '900', fontSize: 21, letterSpacing: 4 }, tagline: { fontSize: 11, color: '#6B7F72', marginTop: 4 }, language: { padding: 10, borderWidth: 1, borderColor: '#D9E1D7', borderRadius: 12 }, hero: { marginVertical: 20 }, eyebrow: { color: '#5D7C67', fontSize: 11, fontWeight: '800', letterSpacing: 1.4 }, title: { color: '#183A2C', fontSize: 36, fontWeight: '800', lineHeight: 43, marginTop: 12 }, subtitle: { color: '#718275', fontSize: 14, lineHeight: 22, marginTop: 8 }, card: { backgroundColor: '#fff', padding: 24, borderRadius: 24, borderWidth: 1, borderColor: '#E1E7DD' }, cardTitle: { fontSize: 25, color: '#183A2C', fontWeight: '800', marginTop: 9 }, phone: { fontSize: 16, color: '#65776C', marginTop: 10 }, roles: { flexDirection: 'row', padding: 4, backgroundColor: '#F0F3EC', borderRadius: 14, marginBottom: 24 }, role: { flex: 1, padding: 13, alignItems: 'center', borderRadius: 10 }, selectedRole: { backgroundColor: '#117554' }, roleText: { color: '#647A6B', fontWeight: '700' }, selectedText: { color: '#fff' }, label: { color: '#395542', fontSize: 13, fontWeight: '700', marginBottom: 8 }, input: { backgroundColor: '#FAFBF7', borderWidth: 1, borderColor: '#D9E3D6', padding: 15, fontSize: 19, borderRadius: 12, marginBottom: 20, color: '#183A2C', textAlign: 'left' }, primary: { backgroundColor: '#117554', padding: 16, minHeight: 54, alignItems: 'center', justifyContent: 'center', borderRadius: 12 }, primaryText: { color: '#fff', fontSize: 16, fontWeight: '800' }, secondary: { padding: 15, alignItems: 'center', marginTop: 8 }, secondaryText: { color: '#117554', fontWeight: '700' }, disabled: { opacity: 0.5 }, dev: { padding: 12, backgroundColor: '#FFF4D9', borderRadius: 12, marginBottom: 16 }, devText: { color: '#7B652E', fontSize: 11 }, devCode: { fontSize: 24, fontWeight: '800', letterSpacing: 6, color: '#715821', marginTop: 5 }, notice: { padding: 15, backgroundColor: '#EFF5EB', borderRadius: 12, marginTop: 20 }, noticeTitle: { color: '#365B42', fontWeight: '800', fontSize: 15 }, badges: { flexDirection: 'row', gap: 6, marginTop: 14, flexWrap: 'wrap' }, badge: { padding: 8, backgroundColor: '#E6F1E6', borderRadius: 8, color: '#386447', fontSize: 11, fontWeight: '700' }, error: { padding: 14, backgroundColor: '#FCEDE6', color: '#9C432D', borderRadius: 12, lineHeight: 21 }, footer: { color: '#899589', fontSize: 12, textAlign: 'center', lineHeight: 19 }, back: { textAlign: 'center', fontSize: 12, color: '#708173', paddingTop: 10 }, rtl: { textAlign: 'right', writingDirection: 'rtl' },
});
