import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import type { ImagePickerAsset } from 'expo-image-picker';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  getMyDriverApplication,
  submitDriverApplication,
  type DriverDocumentKind,
  type DriverDocumentSelection,
} from '../auth/driver-service';
import { authConfigured } from '../auth/supabase';
import type { DriverApplication, DriverApplicationInput, SafarProfile } from '../auth/types';
import { SERVICE_CATEGORIES } from '../lib/ride-types';
import { normalizeWhatsAppNumber } from '../lib/driver-contact';

type Props = { userId: string; profile: SafarProfile | null; onBack: () => void; onProfileUpdated: () => void };
type City = 'Islamabad' | 'Rawalpindi' | 'Lahore' | 'Karachi' | 'Peshawar' | 'Faisalabad' | 'Multan' | 'Quetta' | 'Other';

const CITIES: City[] = ['Islamabad', 'Rawalpindi', 'Lahore', 'Karachi', 'Peshawar', 'Faisalabad', 'Multan', 'Quetta', 'Other'];
const AREAS: Partial<Record<Exclude<City, 'Other'>, string[]>> = {
  Islamabad: ['F-6', 'F-7', 'F-8', 'G-6', 'G-8', 'G-9', 'G-10', 'I-8', 'I-9', 'I-10', 'Blue Area', 'Bahria Town', 'DHA', 'Airport'],
  Rawalpindi: ['Saddar', 'Satellite Town', 'Bahria Town', 'DHA', 'Chaklala', 'Commercial Market', 'Peshawar Road', 'Raja Bazaar', 'Airport'],
  Lahore: ['Gulberg', 'DHA', 'Johar Town', 'Model Town', 'Bahria Town', 'Cantt', 'Wapda Town', 'Allama Iqbal Town', 'Faisal Town', 'Thokar'],
  Karachi: ['Clifton', 'DHA', 'Saddar', 'Gulshan-e-Iqbal', 'North Nazimabad', 'PECHS', 'Malir', 'Korangi', 'Shah Faisal', 'Airport'],
  Peshawar: ['Hayatabad', 'University Town', 'Saddar', 'Cantt', 'Ring Road', 'Board Bazaar', 'Warsak Road', 'Dabgari'],
  Faisalabad: ['D Ground', 'Peoples Colony', 'Madina Town', 'Civil Lines', 'Samanabad', 'Jaranwala Road', 'Canal Road'],
  Multan: ['Gulgasht', 'Cantt', 'Shah Rukn-e-Alam', 'Bosan Road', 'Mumtazabad', 'Chowk Kumharanwala'],
  Quetta: ['Jinnah Town', 'Satellite Town', 'Cantt', 'Sariab', 'Brewery Road', 'Airport Road'],
};

const emptyDocuments = (): DriverDocumentSelection => ({
  driver_photo: null,
  cnic_front: null,
  cnic_back: null,
  license_photo: null,
});

export default function DriverApplicationScreen({ userId, profile, onBack, onProfileUpdated }: Props) {
  const [application, setApplication] = useState<DriverApplication | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [customCity, setCustomCity] = useState('');
  const [otherAreas, setOtherAreas] = useState('');
  const [documents, setDocuments] = useState<DriverDocumentSelection>(emptyDocuments);
  const [form, setForm] = useState<DriverApplicationInput>({
    full_name: profile?.full_name ?? '',
    phone: profile?.phone ?? '',
    national_id: '',
    license_number: '',
    vehicle_type: 'car',
    vehicle_make: '',
    vehicle_model: '',
    vehicle_color: '',
    plate_number: '',
    service_city: 'Islamabad',
    service_areas: [],
  });

  useEffect(() => {
    let active = true;
    void getMyDriverApplication(userId)
      .then((data) => {
        if (!active) return;
        setApplication(data);
        if (data) {
          const cityIsKnown = CITIES.includes(data.service_city as City);
          setCustomCity(cityIsKnown ? '' : data.service_city ?? '');
          setOtherAreas((data.service_areas ?? []).join(', '));
          setForm({
            full_name: data.full_name,
            phone: data.phone,
            national_id: data.national_id,
            license_number: data.license_number,
            vehicle_type: data.vehicle_type,
            vehicle_make: data.vehicle_make,
            vehicle_model: data.vehicle_model,
            vehicle_color: data.vehicle_color,
            plate_number: data.plate_number,
            service_city: cityIsKnown && data.service_city ? data.service_city : data.service_city ? 'Other' : 'Islamabad',
            service_areas: cityIsKnown ? data.service_areas ?? [] : [],
          });
        }
      })
      .catch((reason) => { if (active) setError(reason instanceof Error ? reason.message : 'Could not load the driver application.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [userId]);

  function change<K extends keyof DriverApplicationInput>(key: K, value: DriverApplicationInput[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  function toggleArea(area: string) {
    setForm((current) => ({
      ...current,
      service_areas: current.service_areas.includes(area)
        ? current.service_areas.filter((selected) => selected !== area)
        : [...current.service_areas, area],
    }));
  }

  async function chooseDocument(kind: DriverDocumentKind, source: 'library' | 'camera') {
    setError('');
    try {
      let result: ImagePicker.ImagePickerResult;
      if (source === 'camera') {
        const permission = await ImagePicker.requestCameraPermissionsAsync();
        if (!permission.granted) {
          setError('Allow camera access in your device settings to take a verification photo.');
          return;
        }
        result = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.72, allowsEditing: false });
      } else {
        result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.72, allowsEditing: false });
      }
      if (!result.canceled) setDocuments((current) => ({ ...current, [kind]: result.assets[0] }));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not open the photo picker.');
    }
  }

  async function submit() {
    setError('');
    setMessage('');
    const nationalId = form.national_id.replace(/\D/g, '');
    const city = form.service_city === 'Other' ? customCity.trim() : form.service_city.trim();
    const areas = form.service_city === 'Other'
      ? otherAreas.split(',').map((area) => area.trim()).filter(Boolean)
      : form.service_areas;

    if (form.full_name.trim().length < 2 || !normalizeWhatsAppNumber(form.phone)) {
      setError('Enter your legal name and a valid WhatsApp number, such as 03xx xxxxxxx or +92 3xx xxxxxxx.');
      return;
    }
    if (nationalId.length !== 13) {
      setError('Enter the 13-digit CNIC number without dashes.');
      return;
    }
    if (!form.license_number.trim() || !form.vehicle_make.trim() || !form.vehicle_model.trim() || !form.vehicle_color.trim() || !form.plate_number.trim()) {
      setError('Complete your driving licence number and vehicle details.');
      return;
    }
    if (city.length < 2 || areas.length === 0) {
      setError('Select your city and at least one area where you want to drive.');
      return;
    }
    const hasMissingPhoto = [
      documents.driver_photo || application?.driver_photo_path,
      documents.cnic_front || application?.cnic_front_path,
      documents.cnic_back || application?.cnic_back_path,
      documents.license_photo || application?.license_photo_path,
    ].some((path) => !path);
    if (hasMissingPhoto) {
      setError('Add a driver photo, both sides of your CNIC, and a driving licence photo.');
      return;
    }

    setSaving(true);
    try {
      await submitDriverApplication({
        ...form,
        full_name: form.full_name.trim(),
        phone: form.phone.trim(),
        national_id: nationalId,
        license_number: form.license_number.trim(),
        service_city: city,
        service_areas: areas,
      }, userId, documents, application);
      const updated = await getMyDriverApplication(userId);
      setApplication(updated);
      setDocuments(emptyDocuments());
      onProfileUpdated();
      setMessage('Application submitted for admin review. SAFAR driver features unlock after approval.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not submit the driver application.');
    } finally {
      setSaving(false);
    }
  }

  const status = application?.status;
  const canEdit = !application || status === 'rejected';
  const selectedCity = form.service_city as City;

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
          <View style={styles.header}>
            <Pressable onPress={onBack}><Text style={styles.back}>← Back</Text></Pressable>
            <Text style={styles.brand}>SAFAR</Text>
          </View>
          <View style={styles.card}>
            <Text style={styles.eyebrow}>DRIVER ACCOUNT</Text>
            <Text style={styles.title}>Driver verification</Text>
            <Text style={styles.subtitle}>Add your identity photos, vehicle details, and the areas where you want to drive. An admin must approve your application first.</Text>

            {loading ? <ActivityIndicator style={styles.loader} color="#147858" /> : null}

            {!loading && status === 'approved' ? (
              <View style={styles.statusCard}>
                <Text style={styles.statusTitle}>✓ Driver verified</Text>
                <Text style={styles.statusCopy}>Your driver account is approved. Switch to Driver mode and go online to receive nearby ride requests.</Text>
              </View>
            ) : null}

            {!loading && status === 'pending' && application ? (
              <View style={styles.statusCard}>
                <Text style={styles.statusTitle}>Application pending</Text>
                <Text style={styles.statusCopy}>Your details and verification photos are with a SAFAR admin. Driver features stay locked until approval.</Text>
                <Text style={styles.statusMeta}>Submitted {new Date(application.created_at).toLocaleDateString()}</Text>
              </View>
            ) : null}

            {!loading && status === 'rejected' && application ? (
              <View style={styles.rejectedCard}>
                <Text style={styles.rejectedTitle}>Changes needed</Text>
                <Text style={styles.statusCopy}>{application.admin_note || 'Review the details and submit an updated application.'}</Text>
              </View>
            ) : null}

            {!loading && canEdit ? (
              <>
                <Field label="LEGAL NAME" value={form.full_name} onChangeText={(value) => change('full_name', value)} placeholder="Name as on CNIC" autoCapitalize="words" />
                <Field label="PHONE / WHATSAPP NUMBER" value={form.phone} onChangeText={(value) => change('phone', value)} placeholder="03xx xxxxxxx or +92 3xx xxxxxxx" keyboardType="phone-pad" />
                <Text style={styles.subtitle}>Use a number registered on WhatsApp. Passengers can contact you on this number after you accept their ride.</Text>
                <Field label="CNIC · 13 DIGITS" value={form.national_id} onChangeText={(value) => change('national_id', value.replace(/\D/g, '').slice(0, 13))} placeholder="3520212345671" keyboardType="number-pad" maxLength={13} />
                <Field label="DRIVING LICENCE NUMBER" value={form.license_number} onChangeText={(value) => change('license_number', value)} placeholder="Licence number" autoCapitalize="characters" />

                <Text style={styles.fieldLabel}>VEHICLE TYPE</Text>
                <View style={styles.vehicleChoices}>
                  {SERVICE_CATEGORIES.map(({ id: type, label }) => (
                    <Pressable key={type} style={[styles.choice, form.vehicle_type === type && styles.choiceActive]} onPress={() => change('vehicle_type', type)}>
                      <Text style={[styles.choiceText, form.vehicle_type === type && styles.choiceTextActive]}>{label}</Text>
                    </Pressable>
                  ))}
                </View>
                <View style={styles.twoCols}>
                  <Field label="MAKE" value={form.vehicle_make} onChangeText={(value) => change('vehicle_make', value)} placeholder="Toyota" autoCapitalize="words" />
                  <Field label="MODEL / YEAR" value={form.vehicle_model} onChangeText={(value) => change('vehicle_model', value)} placeholder="Corolla 2022" autoCapitalize="words" />
                </View>
                <View style={styles.twoCols}>
                  <Field label="COLOR" value={form.vehicle_color} onChangeText={(value) => change('vehicle_color', value)} placeholder="White" autoCapitalize="words" />
                  <Field label="REGISTRATION PLATE" value={form.plate_number} onChangeText={(value) => change('plate_number', value)} placeholder="ABC 123" autoCapitalize="characters" />
                </View>

                <Text style={styles.fieldLabel}>CITY YOU WANT TO DRIVE IN</Text>
                <View style={styles.chips}>
                  {CITIES.map((cityOption) => (
                    <Pressable key={cityOption} style={[styles.chip, selectedCity === cityOption && styles.chipActive]} onPress={() => {
                      change('service_city', cityOption);
                      change('service_areas', []);
                      setOtherAreas('');
                    }}>
                      <Text style={[styles.chipText, selectedCity === cityOption && styles.chipTextActive]}>{cityOption}</Text>
                    </Pressable>
                  ))}
                </View>
                {selectedCity === 'Other' ? (
                  <>
                    <Field label="CITY / TOWN" value={customCity} onChangeText={setCustomCity} placeholder="Enter your city" autoCapitalize="words" />
                    <Field label="DRIVING AREAS · COMMA SEPARATED" value={otherAreas} onChangeText={setOtherAreas} placeholder="Area 1, Area 2" autoCapitalize="words" />
                  </>
                ) : (
                  <>
                    <Text style={styles.areaHint}>Select every nearby area you can serve.</Text>
                    <View style={styles.chips}>
                      {(AREAS[selectedCity as Exclude<City, 'Other'>] ?? []).map((area) => (
                        <Pressable key={area} style={[styles.chip, form.service_areas.includes(area) && styles.chipActive]} onPress={() => toggleArea(area)}>
                          <Text style={[styles.chipText, form.service_areas.includes(area) && styles.chipTextActive]}>{area}</Text>
                        </Pressable>
                      ))}
                    </View>
                  </>
                )}

                <Text style={[styles.fieldLabel, styles.documentsLabel]}>VERIFICATION PHOTOS</Text>
                <Text style={styles.areaHint}>Clear photos are required. They stay in private storage and are visible only to you and SAFAR admins.</Text>
                <DocumentField label="Driver photo" asset={documents.driver_photo} hasExisting={Boolean(application?.driver_photo_path)} onLibrary={() => void chooseDocument('driver_photo', 'library')} onCamera={Platform.OS === 'web' ? undefined : () => void chooseDocument('driver_photo', 'camera')} />
                <DocumentField label="CNIC front" asset={documents.cnic_front} hasExisting={Boolean(application?.cnic_front_path)} onLibrary={() => void chooseDocument('cnic_front', 'library')} onCamera={Platform.OS === 'web' ? undefined : () => void chooseDocument('cnic_front', 'camera')} />
                <DocumentField label="CNIC back" asset={documents.cnic_back} hasExisting={Boolean(application?.cnic_back_path)} onLibrary={() => void chooseDocument('cnic_back', 'library')} onCamera={Platform.OS === 'web' ? undefined : () => void chooseDocument('cnic_back', 'camera')} />
                <DocumentField label="Driving licence photo" asset={documents.license_photo} hasExisting={Boolean(application?.license_photo_path)} onLibrary={() => void chooseDocument('license_photo', 'library')} onCamera={Platform.OS === 'web' ? undefined : () => void chooseDocument('license_photo', 'camera')} />

                <View style={styles.privacyCard}>
                  <Text style={styles.privacyTitle}>Private verification details</Text>
                  <Text style={styles.privacyCopy}>CNIC and licence photos are stored in a private SAFAR bucket. Only your account and authorised SAFAR admins can access them for verification.</Text>
                </View>
                {error ? <Text style={styles.error}>{error}</Text> : null}
                {message ? <Text style={styles.success}>{message}</Text> : null}
                <Pressable style={[styles.primary, (saving || !authConfigured) && styles.disabled]} onPress={() => void submit()} disabled={saving || !authConfigured}>
                  {saving ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.primaryText}>{status === 'rejected' ? 'Resubmit for review' : 'Submit for verification'}</Text>}
                </Pressable>
              </>
            ) : null}

            {!authConfigured ? <Text style={styles.error}>Connect SAFAR to its separate Supabase project before submitting personal details.</Text> : null}
            {!error && loading === false && !canEdit && status !== 'approved' && status !== 'pending' ? <Text style={styles.error}>Driver application could not be loaded.</Text> : null}
            {error && !canEdit ? <Text style={styles.error}>{error}</Text> : null}
            <Pressable style={styles.secondary} onPress={onBack}><Text style={styles.secondaryText}>Back to SAFAR</Text></Pressable>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function Field(props: React.ComponentProps<typeof TextInput> & { label: string }) {
  const { label, ...inputProps } = props;
  return <View style={styles.field}><Text style={styles.fieldLabel}>{label}</Text><TextInput {...inputProps} style={styles.input} placeholderTextColor="#9BA49B" autoCorrect={false} /></View>;
}

function DocumentField({ label, asset, hasExisting, onLibrary, onCamera }: {
  label: string;
  asset: ImagePickerAsset | null;
  hasExisting: boolean;
  onLibrary: () => void;
  onCamera?: () => void;
}) {
  return (
    <View style={styles.documentRow}>
      {asset ? <Image source={{ uri: asset.uri }} style={styles.documentPreview} /> : <View style={styles.documentPlaceholder}><Text style={styles.documentPlaceholderText}>IMG</Text></View>}
      <View style={styles.documentDetails}>
        <Text style={styles.documentName}>{label}</Text>
        <Text style={styles.documentStatus}>{asset ? 'New photo selected' : hasExisting ? 'Photo already on file' : 'Required'}</Text>
        <View style={styles.documentActions}>
          <Pressable style={styles.photoButton} onPress={onLibrary}><Text style={styles.photoButtonText}>{asset || hasExisting ? 'Replace' : 'Choose photo'}</Text></Pressable>
          {onCamera ? <Pressable style={styles.cameraButton} onPress={onCamera}><Text style={styles.cameraButtonText}>Camera</Text></Pressable> : null}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#F4F5EF' },
  flex: { flex: 1 },
  page: { padding: 20, paddingBottom: 40, gap: 13 },
  header: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  back: { color: '#28644A', fontSize: 12, fontWeight: '800' },
  brand: { color: '#17352A', fontSize: 15, fontWeight: '900', letterSpacing: 2 },
  card: { padding: 19, borderRadius: 20, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E8ECE5' },
  eyebrow: { color: '#698474', fontSize: 9, fontWeight: '900', letterSpacing: 1.1 },
  title: { marginTop: 5, color: '#193528', fontSize: 21, fontWeight: '800' },
  subtitle: { marginTop: 5, marginBottom: 17, color: '#7F8B80', fontSize: 11, lineHeight: 17 },
  loader: { marginVertical: 20 },
  field: { flex: 1, marginBottom: 12 },
  fieldLabel: { marginBottom: 6, color: '#77857A', fontSize: 9, fontWeight: '800', letterSpacing: 0.7 },
  input: { minHeight: 45, paddingHorizontal: 11, borderWidth: 1, borderColor: '#E4E9E1', borderRadius: 10, color: '#243A2E', fontSize: 12, backgroundColor: '#FBFCF9' },
  vehicleChoices: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginBottom: 14 },
  choice: { minWidth: 65, minHeight: 38, paddingHorizontal: 8, alignItems: 'center', justifyContent: 'center', borderRadius: 10, borderWidth: 1, borderColor: '#E4E9E1', backgroundColor: '#FBFCF9' },
  choiceActive: { borderColor: '#A9C9B4', backgroundColor: '#E8F1EA' },
  choiceText: { color: '#718074', fontSize: 10, fontWeight: '700' },
  choiceTextActive: { color: '#276446' },
  twoCols: { flexDirection: 'row', gap: 10 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginBottom: 10 },
  chip: { minHeight: 34, paddingHorizontal: 11, alignItems: 'center', justifyContent: 'center', borderRadius: 18, borderWidth: 1, borderColor: '#E4E9E1', backgroundColor: '#FBFCF9' },
  chipActive: { borderColor: '#A9C9B4', backgroundColor: '#E8F1EA' },
  chipText: { color: '#718074', fontSize: 10, fontWeight: '700' },
  chipTextActive: { color: '#276446' },
  areaHint: { marginTop: -2, marginBottom: 8, color: '#889388', fontSize: 10, lineHeight: 15 },
  documentsLabel: { marginTop: 8 },
  documentRow: { flexDirection: 'row', alignItems: 'center', gap: 11, padding: 10, marginBottom: 8, borderRadius: 12, borderWidth: 1, borderColor: '#E8ECE5', backgroundColor: '#FBFCF9' },
  documentPreview: { width: 66, height: 66, borderRadius: 9, backgroundColor: '#EEF1EB' },
  documentPlaceholder: { width: 66, height: 66, alignItems: 'center', justifyContent: 'center', borderRadius: 9, backgroundColor: '#E9EFE8' },
  documentPlaceholderText: { color: '#7C8D7E', fontSize: 11, fontWeight: '900' },
  documentDetails: { flex: 1 },
  documentName: { color: '#34483A', fontSize: 11, fontWeight: '800' },
  documentStatus: { marginTop: 3, color: '#899489', fontSize: 9 },
  documentActions: { flexDirection: 'row', gap: 7, marginTop: 7 },
  photoButton: { minHeight: 30, paddingHorizontal: 10, alignItems: 'center', justifyContent: 'center', borderRadius: 8, backgroundColor: '#E7F1E9' },
  photoButtonText: { color: '#276446', fontSize: 9, fontWeight: '800' },
  cameraButton: { minHeight: 30, paddingHorizontal: 10, alignItems: 'center', justifyContent: 'center', borderRadius: 8, borderWidth: 1, borderColor: '#DCE4DA' },
  cameraButtonText: { color: '#476653', fontSize: 9, fontWeight: '700' },
  privacyCard: { padding: 12, marginTop: 5, marginBottom: 12, borderRadius: 11, backgroundColor: '#EEF1EB' },
  privacyTitle: { color: '#46584A', fontSize: 10, fontWeight: '800' },
  privacyCopy: { marginTop: 4, color: '#7B877B', fontSize: 9, lineHeight: 14 },
  primary: { minHeight: 47, alignItems: 'center', justifyContent: 'center', borderRadius: 11, backgroundColor: '#147858' },
  primaryText: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },
  disabled: { opacity: 0.55 },
  secondary: { minHeight: 43, alignItems: 'center', justifyContent: 'center', marginTop: 11, borderRadius: 11, borderWidth: 1, borderColor: '#DCE4DA' },
  secondaryText: { color: '#476653', fontSize: 11, fontWeight: '700' },
  statusCard: { padding: 15, borderRadius: 13, backgroundColor: '#E7F2E8', borderWidth: 1, borderColor: '#D5E9D8' },
  statusTitle: { color: '#1D6441', fontSize: 14, fontWeight: '800' },
  statusCopy: { marginTop: 5, color: '#5E7764', fontSize: 11, lineHeight: 17 },
  statusMeta: { marginTop: 10, color: '#79917D', fontSize: 9 },
  rejectedCard: { padding: 14, marginBottom: 16, borderRadius: 12, backgroundColor: '#FFF2E9', borderWidth: 1, borderColor: '#F2DCCE' },
  rejectedTitle: { color: '#90502D', fontSize: 13, fontWeight: '800' },
  error: { marginVertical: 9, color: '#A63737', fontSize: 10, lineHeight: 15 },
  success: { marginVertical: 9, color: '#276446', fontSize: 10, lineHeight: 15 },
});
