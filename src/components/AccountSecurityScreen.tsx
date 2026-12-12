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
import { supabase } from '../auth/supabase';

type Props = { email: string; onBack: () => void };

export default function AccountSecurityScreen({ email, onBack }: Props) {
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  async function changePassword() {
    setError('');
    setMessage('');
    if (newPassword.length < 8) {
      setError('New password must be at least 8 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('The passwords do not match.');
      return;
    }
    if (!supabase) {
      setError('SAFAR authentication is not connected.');
      return;
    }

    setSaving(true);
    try {
      const { error: updateError } = await supabase.auth.updateUser({ password: newPassword });
      if (updateError) throw updateError;
      setNewPassword('');
      setConfirmPassword('');
      setMessage('Password changed. Use the new password next time you sign in.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not change the password.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
          <View style={styles.header}>
            <Pressable onPress={onBack}><Text style={styles.back}>← Back</Text></Pressable>
            <Text style={styles.brand}>SAFAR</Text>
          </View>
          <View style={styles.card}>
            <Text style={styles.eyebrow}>ACCOUNT SECURITY</Text>
            <Text style={styles.title}>Change password</Text>
            <Text style={styles.subtitle}>Signed in as {email || 'your SAFAR account'}</Text>
            <Field label="NEW PASSWORD" value={newPassword} onChangeText={setNewPassword} placeholder="At least 8 characters" />
            <Field label="CONFIRM NEW PASSWORD" value={confirmPassword} onChangeText={setConfirmPassword} placeholder="Enter it again" />
            {error ? <Text style={styles.error}>{error}</Text> : null}
            {message ? <Text style={styles.success}>{message}</Text> : null}
            <Pressable style={[styles.primary, saving && styles.disabled]} onPress={() => void changePassword()} disabled={saving}>
              {saving ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.primaryText}>Save new password</Text>}
            </Pressable>
            <Pressable style={styles.secondary} onPress={onBack}><Text style={styles.secondaryText}>Back to SAFAR</Text></Pressable>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function Field({ label, ...props }: React.ComponentProps<typeof TextInput> & { label: string }) {
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput {...props} secureTextEntry autoCapitalize="none" autoCorrect={false} style={styles.input} placeholderTextColor="#9BA49B" />
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#F4F5EF' },
  flex: { flex: 1 },
  page: { flexGrow: 1, padding: 20, paddingBottom: 40, gap: 13 },
  header: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  back: { color: '#28644A', fontSize: 12, fontWeight: '800' },
  brand: { color: '#17352A', fontSize: 15, fontWeight: '900', letterSpacing: 2 },
  card: { width: '100%', maxWidth: 620, alignSelf: 'center', padding: 20, borderRadius: 20, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E8ECE5' },
  eyebrow: { color: '#698474', fontSize: 9, fontWeight: '900', letterSpacing: 1.1 },
  title: { marginTop: 6, color: '#193528', fontSize: 22, fontWeight: '800' },
  subtitle: { marginTop: 5, marginBottom: 20, color: '#7F8B80', fontSize: 11 },
  field: { marginBottom: 13 },
  fieldLabel: { marginBottom: 6, color: '#77857A', fontSize: 9, fontWeight: '800', letterSpacing: 0.7 },
  input: { minHeight: 46, paddingHorizontal: 12, borderWidth: 1, borderColor: '#E4E9E1', borderRadius: 10, color: '#243A2E', fontSize: 12, backgroundColor: '#FBFCF9' },
  error: { marginVertical: 8, color: '#A63737', fontSize: 10, lineHeight: 15 },
  success: { marginVertical: 8, color: '#276446', fontSize: 10, lineHeight: 15 },
  primary: { minHeight: 47, alignItems: 'center', justifyContent: 'center', marginTop: 4, borderRadius: 11, backgroundColor: '#147858' },
  primaryText: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },
  disabled: { opacity: 0.6 },
  secondary: { minHeight: 43, alignItems: 'center', justifyContent: 'center', marginTop: 10, borderRadius: 11, borderWidth: 1, borderColor: '#DCE4DA' },
  secondaryText: { color: '#476653', fontSize: 11, fontWeight: '700' },
});
