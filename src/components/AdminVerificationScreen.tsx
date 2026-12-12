import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { getDriverDocumentUrls, getPendingDriverApplications, reviewDriverApplication, type DriverDocumentUrls } from '../auth/driver-service';
import type { DriverApplication, SafarProfile } from '../auth/types';
import AdminPanelLink from './AdminPanelLink';

type Props = { profile: SafarProfile | null; onBack: () => void };
type ReviewDocuments = { urls: DriverDocumentUrls | null; error?: string };
const DOCUMENT_LABELS = [
  ['driver_photo', 'Driver photo'],
  ['cnic_front', 'CNIC front'],
  ['cnic_back', 'CNIC back'],
  ['license_photo', 'Driving licence'],
] as const;

export default function AdminVerificationScreen({ profile, onBack }: Props) {
  const [applications, setApplications] = useState<DriverApplication[]>([]);
  const [documentUrls, setDocumentUrls] = useState<Record<string, ReviewDocuments>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      const pending = await getPendingDriverApplications();
      setApplications(pending);
      const signedDocuments = await Promise.all(pending.map(async (application) => {
        try {
          return [application.id, { urls: await getDriverDocumentUrls(application) }] as const;
        } catch (reason) {
          return [application.id, { urls: null, error: reason instanceof Error ? reason.message : 'Could not open private verification photos.' }] as const;
        }
      }));
      setDocumentUrls(Object.fromEntries(signedDocuments));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not load applications.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!profile?.is_admin) {
      setLoading(false);
      return;
    }
    void load();
  }, [load, profile?.is_admin]);

  async function decide(application: DriverApplication, decision: 'approved' | 'rejected') {
    setBusyId(application.id);
    setError('');
    setMessage('');
    try {
      await reviewDriverApplication(application.id, decision, notes[application.id] ?? '');
      setMessage(`${application.full_name} was ${decision}.`);
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not save this review.');
    } finally {
      setBusyId('');
    }
  }

  if (!profile?.is_admin) {
    return <Notice onBack={onBack} title="Admin access required" body="Only an account explicitly granted SAFAR admin access can review drivers." />;
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <ScrollView contentContainerStyle={styles.page}>
        <View style={styles.header}><Pressable onPress={onBack}><Text style={styles.back}>← Back</Text></Pressable><Text style={styles.brand}>SAFAR ADMIN</Text></View>
        <Text style={styles.title}>Driver verification</Text>
        <Text style={styles.subtitle}>Check the applicant's identity photos, licence, vehicle, and selected service areas before approval.</Text>
        <AdminPanelLink />
        {error ? <Text style={styles.error}>{error}</Text> : null}
        {message ? <Text style={styles.success}>{message}</Text> : null}
        <Pressable style={styles.refresh} onPress={() => { setLoading(true); void load(); }} disabled={loading}>
          <Text style={styles.refreshText}>{loading ? 'Loading applications…' : 'Refresh applications'}</Text>
        </Pressable>
        {loading ? <ActivityIndicator style={styles.loader} color="#147858" /> : null}
        {!loading && !error && applications.length === 0 ? <View style={styles.empty}><Text style={styles.emptyTitle}>No pending applications</Text><Text style={styles.emptyCopy}>New driver applications will appear here.</Text></View> : null}

        {applications.map((application) => {
          const paths = [application.driver_photo_path, application.cnic_front_path, application.cnic_back_path, application.license_photo_path];
          const docs = documentUrls[application.id];
          const documentsComplete = paths.every(Boolean)
            && Boolean(application.service_city)
            && Boolean(application.service_areas?.length)
            && DOCUMENT_LABELS.every(([key]) => Boolean(docs?.urls?.[key]));
          return (
            <View key={application.id} style={styles.card}>
              <View style={styles.cardTitleRow}><Text style={styles.cardTitle}>{application.full_name}</Text><Text style={styles.pending}>PENDING</Text></View>
              <Detail label="Phone" value={application.phone} />
              <Detail label="CNIC" value={application.national_id} />
              <Detail label="Driving licence" value={application.license_number} />
              <Detail label="Vehicle" value={`${application.vehicle_type} · ${application.vehicle_make} ${application.vehicle_model}`} />
              <Detail label="Color / plate" value={`${application.vehicle_color} · ${application.plate_number}`} />
              <Detail label="Service city" value={application.service_city || 'Not selected'} />
              <Detail label="Driving areas" value={application.service_areas?.join(', ') || 'Not selected'} />
              <Text style={styles.documentsHeading}>IDENTITY PHOTOS</Text>
              {docs?.error ? <Text style={styles.error}>{docs.error}</Text> : null}
              <View style={styles.documentGrid}>
                {DOCUMENT_LABELS.map(([key, label]) => {
                  const uri = docs?.urls?.[key];
                  return (
                    <View key={key} style={styles.documentTile}>
                      {uri ? <Image source={{ uri }} style={styles.documentImage} resizeMode="cover" /> : <View style={styles.documentMissing}><Text style={styles.missingText}>Not uploaded</Text></View>}
                      <Text style={styles.documentLabel}>{label}</Text>
                    </View>
                  );
                })}
              </View>
              {!documentsComplete ? <Text style={styles.incomplete}>This legacy application is missing required photos or service areas. Reject it with a note so the applicant can resubmit.</Text> : null}
              <TextInput
                value={notes[application.id] ?? ''}
                onChangeText={(value) => setNotes((current) => ({ ...current, [application.id]: value }))}
                style={styles.noteInput}
                placeholder="Optional note for applicant"
                placeholderTextColor="#9BA49B"
                multiline
              />
              <View style={styles.actions}>
                <Pressable style={[styles.approve, (!documentsComplete || Boolean(busyId)) && styles.disabled]} onPress={() => void decide(application, 'approved')} disabled={!documentsComplete || Boolean(busyId)}>
                  {busyId === application.id ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.actionText}>Approve driver</Text>}
                </Pressable>
                <Pressable style={[styles.reject, busyId === application.id && styles.disabled]} onPress={() => void decide(application, 'rejected')} disabled={Boolean(busyId)}>
                  <Text style={styles.rejectText}>Reject</Text>
                </Pressable>
              </View>
            </View>
          );
        })}
        <Pressable style={styles.secondary} onPress={onBack}><Text style={styles.secondaryText}>Back to SAFAR</Text></Pressable>
      </ScrollView>
    </SafeAreaView>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return <View style={styles.detail}><Text style={styles.detailLabel}>{label}</Text><Text style={styles.detailValue}>{value}</Text></View>;
}

function Notice({ onBack, title, body }: { onBack: () => void; title: string; body: string }) {
  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.notice}><Text style={styles.title}>{title}</Text><Text style={styles.subtitle}>{body}</Text><Pressable style={styles.secondary} onPress={onBack}><Text style={styles.secondaryText}>Back to SAFAR</Text></Pressable></View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#F4F5EF' },
  page: { padding: 19, paddingBottom: 38, gap: 13 },
  header: { minHeight: 43, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  back: { color: '#28644A', fontSize: 11, fontWeight: '800' },
  brand: { color: '#17352A', fontSize: 12, fontWeight: '900', letterSpacing: 1.5 },
  title: { color: '#193528', fontSize: 22, fontWeight: '800' },
  subtitle: { marginTop: -8, color: '#7F8B80', fontSize: 11, lineHeight: 17 },
  refresh: { minHeight: 35, alignSelf: 'flex-start', justifyContent: 'center', paddingHorizontal: 12, borderRadius: 9, backgroundColor: '#E7F1E9' },
  refreshText: { color: '#276446', fontSize: 10, fontWeight: '800' },
  loader: { marginVertical: 28 },
  card: { padding: 15, borderRadius: 16, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E8ECE5' },
  cardTitleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  cardTitle: { flex: 1, color: '#20382B', fontSize: 14, fontWeight: '800' },
  pending: { color: '#966B24', fontSize: 8, fontWeight: '900', letterSpacing: 0.7 },
  detail: { flexDirection: 'row', paddingVertical: 6, borderTopWidth: 1, borderColor: '#F0F2ED' },
  detailLabel: { width: 103, color: '#8A958A', fontSize: 9, fontWeight: '700' },
  detailValue: { flex: 1, color: '#46574A', fontSize: 10 },
  documentsHeading: { marginTop: 13, marginBottom: 8, color: '#77857A', fontSize: 9, fontWeight: '900', letterSpacing: 0.7 },
  documentGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  documentTile: { width: '48%', marginBottom: 6 },
  documentImage: { width: '100%', height: 120, borderRadius: 9, backgroundColor: '#EEF1EB' },
  documentMissing: { height: 120, alignItems: 'center', justifyContent: 'center', borderRadius: 9, backgroundColor: '#F1F2EE' },
  missingText: { color: '#929B90', fontSize: 9 },
  documentLabel: { marginTop: 5, color: '#526457', fontSize: 9, fontWeight: '700' },
  incomplete: { marginTop: 8, color: '#A05A39', fontSize: 9, lineHeight: 14 },
  noteInput: { minHeight: 54, marginTop: 9, padding: 10, borderRadius: 9, borderWidth: 1, borderColor: '#E4E9E1', color: '#35483A', fontSize: 10, textAlignVertical: 'top' },
  actions: { flexDirection: 'row', gap: 8, marginTop: 10 },
  approve: { flex: 1, minHeight: 43, alignItems: 'center', justifyContent: 'center', borderRadius: 10, backgroundColor: '#147858' },
  actionText: { color: '#FFFFFF', fontSize: 10, fontWeight: '800' },
  reject: { minWidth: 79, minHeight: 43, alignItems: 'center', justifyContent: 'center', borderRadius: 10, borderWidth: 1, borderColor: '#E5CFC8', backgroundColor: '#FFF8F5' },
  rejectText: { color: '#A34A3E', fontSize: 10, fontWeight: '800' },
  disabled: { opacity: 0.6 },
  empty: { padding: 18, borderRadius: 14, backgroundColor: '#FFFFFF', alignItems: 'center' },
  emptyTitle: { color: '#405448', fontSize: 12, fontWeight: '800' },
  emptyCopy: { marginTop: 4, color: '#8B958B', fontSize: 10 },
  secondary: { minHeight: 43, alignItems: 'center', justifyContent: 'center', marginTop: 4, borderRadius: 11, borderWidth: 1, borderColor: '#DCE4DA' },
  secondaryText: { color: '#476653', fontSize: 11, fontWeight: '700' },
  error: { color: '#A63737', fontSize: 10, lineHeight: 15 },
  success: { color: '#276446', fontSize: 10, lineHeight: 15 },
  notice: { flex: 1, justifyContent: 'center', padding: 24, gap: 15 },
});
