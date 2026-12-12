import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { getRideDriverContact } from '../auth/ride-service';
import { driverWhatsAppUrl } from '../lib/driver-contact';
import type { RideDriverContact, RideRequest } from '../lib/ride-types';

export default function DriverContactCard({ ride }: { ride: RideRequest }) {
  const [contact, setContact] = useState<RideDriverContact | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setContact(null);
    setError('');
    setLoading(true);
    if (ride.status !== 'accepted' || !ride.driver_id) {
      setLoading(false);
      return;
    }
    void getRideDriverContact(ride.id)
      .then((next) => {
        if (!active) return;
        if (!next || next.driver_id !== ride.driver_id) {
          setError('Your driver contact is currently unavailable. Please try again.');
        } else {
          setContact(next);
        }
      })
      .catch((reason) => {
        if (active) setError(reason instanceof Error ? reason.message : 'Could not load your driver contact.');
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [ride.id, ride.driver_id, ride.status, attempt]);

  if (ride.status !== 'accepted' || !ride.driver_id) return null;
  const url = contact?.driver_id === ride.driver_id ? driverWhatsAppUrl(contact.phone, ride) : null;

  function openWhatsApp() {
    if (!url) return;
    setError('');
    // Open directly from the tap so web browsers retain the user gesture.
    void Linking.openURL(url).catch(() => setError('Could not open WhatsApp. Please install WhatsApp or allow it to open in your browser.'));
  }

  return (
    <View style={styles.card}>
      <Text style={styles.label}>CONTACT YOUR DRIVER</Text>
      {loading ? <View style={styles.loading}><ActivityIndicator size="small" color="#147858" /><Text style={styles.hint}>Loading driver contact…</Text></View> : null}
      {contact ? <Text style={styles.name}>{contact.driver_name || 'Your SAFAR driver'}</Text> : null}
      {url ? (
        <>
          <Pressable accessibilityRole="link" accessibilityLabel={`Contact ${contact?.driver_name || 'your driver'} on WhatsApp`} style={styles.button} onPress={openWhatsApp}>
            <Text style={styles.buttonText}>Contact driver on WhatsApp ↗</Text>
          </Pressable>
          <Text style={styles.hint}>Your pickup and destination will be filled in. Tap Send in WhatsApp to share the message.</Text>
        </>
      ) : !loading && contact ? <Text style={styles.hint}>This driver's WhatsApp number is unavailable. Please try refreshing the contact.</Text> : null}
      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
      {!loading && (!url || error) ? <Pressable accessibilityRole="button" style={styles.retry} onPress={() => setAttempt((value) => value + 1)}><Text style={styles.retryText}>Refresh driver contact</Text></Pressable> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { marginTop: 15, padding: 14, borderRadius: 14, backgroundColor: '#EDF6EF', borderWidth: 1, borderColor: '#CFE3D5', gap: 8 },
  label: { color: '#467654', fontSize: 10, fontWeight: '800', letterSpacing: 0.8 },
  name: { color: '#203E2C', fontSize: 16, fontWeight: '800' },
  loading: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  button: { minHeight: 48, paddingVertical: 12, paddingHorizontal: 14, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: '#147858' },
  buttonText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800', textAlign: 'center' },
  hint: { color: '#647A6B', fontSize: 11, lineHeight: 17, flexShrink: 1 },
  error: { color: '#9A4D3D', fontSize: 11, lineHeight: 17 },
  retry: { alignSelf: 'flex-start', paddingVertical: 10, paddingHorizontal: 2 },
  retryText: { color: '#24633F', fontSize: 12, fontWeight: '700' },
});
