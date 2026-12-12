import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import type { DriverApplication, DriverReviewStatus } from '../auth/types';
import {
  acceptRideRequest,
  cancelRideRequest,
  createRideRequest,
  getDriverActiveRides,
  getDriverOffers,
  getNearbyDrivers,
  getPassengerActiveRide,
  getRideRequest,
  loadRideAlternatives,
  removeRideSubscription,
  saveSelectedRideRoute,
  setDriverPresence,
  subscribeToRide,
  subscribeToRideOffers,
} from '../auth/ride-service';
import { SERVICE_CATEGORIES, getDriverServiceCategories, type NearbyDriver, type RideRequest, type RideRoute, type ServiceCategory } from '../lib/ride-types';
import { getGpsPosition, requestGpsPermission } from '../lib/gps';
import { INITIAL_MAP_CENTER } from '../lib/map-style';
import SafarLogo from './SafarLogo';
import JourneyMap from './JourneyMap';
import CancelRideForm from './CancelRideForm';
import SafarMap, { type MapPoint } from './SafarMap';
import DriverContactCard from './DriverContactCard';

type Props = {
  embedded?: boolean;
  onRequireAccount?: () => void;
  userId: string;
  email: string;
  fullName: string;
  initialRole: 'passenger' | 'driver';
  driverApplication: DriverApplication | null;
  driverStatus: DriverReviewStatus | null;
  driverStatusError: string;
  canDrive: boolean;
  isAdmin: boolean;
  onOpenDriver: () => void;
  onOpenAdmin: () => void;
  onOpenSecurity: () => void;
  onOpenProfile:()=>void;
  onOpenDashboard:()=>void;
  onSignOut: () => void;
};

type Coordinate = { latitude: number; longitude: number };
type MapTarget = 'pickup' | 'destination' | null;
type Role = 'passenger' | 'driver';
type GpsPosition = Awaited<ReturnType<typeof getGpsPosition>>;

const money = (value: number) => `PKR ${new Intl.NumberFormat('en-PK').format(value)}`;
const formatDistance = (meters: number) => meters < 1000 ? `${Math.round(meters)} m` : `${(meters / 1000).toFixed(1)} km`;
const formatDuration = (seconds: number) => {
  const minutes = Math.max(1, Math.round(seconds / 60));
  return minutes >= 60 ? `${Math.floor(minutes / 60)} hr ${minutes % 60} min` : `${minutes} min`;
};
const coordinateLabel = (coordinate: Coordinate) => `${coordinate.latitude.toFixed(5)}, ${coordinate.longitude.toFixed(5)}`;

export default function RideMarketplaceScreen(props: Props) {
  const [role, setRole] = useState<Role>(props.initialRole);
  const [gps, setGps] = useState<GpsPosition | null>(null);
  const [pickup, setPickup] = useState<Coordinate | null>(null);
  const [pickupLabel, setPickupLabel] = useState('');
  const [destination, setDestination] = useState('');
  const [destinationPoint, setDestinationPoint] = useState<Coordinate | null>(null);
  const [mapTarget, setMapTarget] = useState<MapTarget>(null);
  const [serviceCategory, setServiceCategory] = useState<ServiceCategory>('bike');
  const [fare, setFare] = useState('');
  const [passengerRide, setPassengerRide] = useState<RideRequest | null>(null);
  const [nearbyDrivers, setNearbyDrivers] = useState<NearbyDriver[]>([]);
  const [driverRide, setDriverRide] = useState<RideRequest | null>(null);
  const [driverOffers, setDriverOffers] = useState<RideRequest[]>([]);
  const [driverOnline, setDriverOnline] = useState(false);
  const [driverCategories, setDriverCategories] = useState<ServiceCategory[]>([]);
  const [routes, setRoutes] = useState<RideRoute[]>([]);
  const [locating, setLocating] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [acceptingRideId, setAcceptingRideId] = useState('');
  const [loadingRoutes, setLoadingRoutes] = useState(false);
  const [savingRoute, setSavingRoute] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const driverPresenceRef = useRef<{ online: boolean; position: Coordinate | null; categories: ServiceCategory[] }>({
    online: false,
    position: null,
    categories: [],
  });
  const seenOfferIds = useRef<Set<string>>(new Set());
  const offersInitialized = useRef(false);

  const allowedDriverCategories = useMemo(
    () => getDriverServiceCategories(props.driverApplication?.vehicle_type),
    [props.driverApplication?.vehicle_type],
  );

  useEffect(() => {
    const next = allowedDriverCategories;
    setDriverCategories((current) => current.length ? current.filter((category) => next.includes(category)) : next);
  }, [allowedDriverCategories]);

  useEffect(() => {
    let active = true;
    void getPassengerActiveRide(props.userId)
      .then((ride) => { if (active) setPassengerRide(ride); })
      .catch((reason) => { if (active) setError(reason instanceof Error ? reason.message : 'Could not restore your active ride.'); });
    return () => { active = false; };
  }, [props.userId]);

  useEffect(() => {
    driverPresenceRef.current = {
      online: driverOnline,
      position: gps ? { latitude: gps.latitude, longitude: gps.longitude } : null,
      categories: driverCategories,
    };
  }, [driverOnline, gps, driverCategories]);

  useEffect(() => () => {
    const current = driverPresenceRef.current;
    if (current.online && current.position) {
      void setDriverPresence({ position: current.position, online: false, categories: [] }).catch(() => undefined);
    }
  }, []);

  const refreshPassengerRide = useCallback(async (rideId: string) => {
    try {
      const ride = await getRideRequest(rideId);
      setPassengerRide(ride.status === 'cancelled' || ride.status === 'completed' ? null : ride);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not refresh the ride status.');
    }
  }, []);

  useEffect(() => {
    if (role !== 'passenger' || !passengerRide) {
      setNearbyDrivers([]);
      return;
    }
    let active = true;
    const load = async () => {
      try {
        const next = await getNearbyDrivers(passengerRide.id);
        if (active) setNearbyDrivers(next);
      } catch {
        if (active) setNearbyDrivers([]);
      }
    };
    const channel = subscribeToRide(passengerRide.id, () => { void refreshPassengerRide(passengerRide.id); });
    void load();
    const timer = setInterval(() => {
      void load();
      void refreshPassengerRide(passengerRide.id);
    }, 9000);
    return () => {
      active = false;
      clearInterval(timer);
      removeRideSubscription(channel);
    };
  }, [role, passengerRide?.id, refreshPassengerRide]);

  const refreshDriverData = useCallback(async (online: boolean, categories: ServiceCategory[]) => {
    if (!online) {
      setDriverOffers([]);
      return;
    }
    try {
      const [offers, activeRides] = await Promise.all([getDriverOffers(categories), getDriverActiveRides()]);
      const nextIds = new Set(offers.map((ride) => ride.id));
      const hasNewOffer = offersInitialized.current && offers.some((ride) => !seenOfferIds.current.has(ride.id));
      seenOfferIds.current = nextIds;
      offersInitialized.current = true;
      setDriverOffers(offers);
      setDriverRide(activeRides[0]??null);
      if (hasNewOffer) setNotice('New nearby SAFAR ride request received.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not load nearby ride offers.');
    }
  }, []);

  useEffect(() => {
    if (role !== 'driver') return;
    let active = true;
    const reload = () => {
      if (!active) return;
      if (driverOnline) {
        void refreshDriverData(true, driverCategories);
      } else {
        setDriverOffers([]);
        void getDriverActiveRides().then((rides) => {
          if (active) setDriverRide(rides[0]??null);
        }).catch(() => undefined);
      }
    };
    const channel = subscribeToRideOffers(reload);
    reload();
    const timer = setInterval(reload, 8000);
    return () => {
      active = false;
      clearInterval(timer);
      removeRideSubscription(channel);
    };
  }, [role, driverOnline, driverCategories, refreshDriverData]);

  useEffect(() => {
    if (role !== 'driver' || !driverOnline || driverCategories.length === 0) return;
    let active = true;
    const publishLocation = async () => {
      try {
        const permission = await requestGpsPermission();
        if (!permission.granted) throw new Error('Allow location access to stay visible to nearby passengers.');
        const position = await getGpsPosition();
        if (!active) return;
        setGps(position);
        await setDriverPresence({
          position: { latitude: position.latitude, longitude: position.longitude },
          online: true,
          categories: driverCategories,
        });
        setError('');
      } catch (reason) {
        if (active) setError(reason instanceof Error ? reason.message : 'Could not update driver location.');
      }
    };
    void publishLocation();
    const timer = setInterval(() => { void publishLocation(); }, 15000);
    return () => { active = false; clearInterval(timer); };
  }, [role, driverOnline, driverCategories]);

  const mapCenter = useMemo<[number, number]>(() => {
    const activeRide = role === 'driver' ? driverRide : passengerRide;
    const location = activeRide
      ? { latitude: activeRide.pickup_latitude, longitude: activeRide.pickup_longitude }
      : role === 'driver' && gps
        ? { latitude: gps.latitude, longitude: gps.longitude }
        : pickup;
    return location ? [location.longitude, location.latitude] : INITIAL_MAP_CENTER;
  }, [role, driverRide?.pickup_latitude, driverRide?.pickup_longitude, passengerRide?.pickup_latitude, passengerRide?.pickup_longitude, gps, pickup]);

  const mapPoints = useMemo<MapPoint[]>(() => {
    const points: MapPoint[] = [];
    const ride = role === 'driver' ? driverRide : passengerRide;
    if (role === 'passenger' && !ride && pickup) points.push({ ...pickup, kind: 'pickup' });
    if (role === 'passenger' && !ride && destinationPoint) points.push({ ...destinationPoint, kind: 'destination' });
    if (ride) {
      points.push({ latitude: ride.pickup_latitude, longitude: ride.pickup_longitude, kind: 'pickup' });
      points.push({ latitude: ride.destination_latitude, longitude: ride.destination_longitude, kind: 'destination' });
    }
    if (role === 'passenger' && passengerRide) {
      nearbyDrivers.forEach((driver) => points.push({ ...driver, kind: 'driver' }));
    }
    if (role === 'driver' && gps) points.push({ latitude: gps.latitude, longitude: gps.longitude, kind: 'driver' });
    return points;
  }, [role, driverRide, passengerRide, pickup, destinationPoint, nearbyDrivers, driverOnline, gps]);

  const activeRoute = role === 'driver' ? driverRide?.route_geometry : passengerRide?.route_geometry;

  async function changeRole(nextRole: Role) {
    if (role === 'driver' && gps) {
      try {
        await setDriverPresence({ position: gps, online: false, categories: [] });
      } catch {
        setError('Could not pause driver location sharing.');
      }
      setDriverOnline(false);
    }
    setRole(nextRole);
    setError('');
  }

  async function locateMe() {
    setError('');
    setNotice('');
    setLocating(true);
    try {
      const permission = await requestGpsPermission();
      if (!permission.granted) throw new Error(Platform.OS === 'web'
        ? 'Allow Location for localhost in browser site settings, then try again.'
        : 'Allow precise location to set your pickup.');
      const position = await getGpsPosition();
      setGps(position);
      setPickup({ latitude: position.latitude, longitude: position.longitude });
      setPickupLabel('Current location');
      setNotice(Platform.OS === 'web' ? 'Browser location set as pickup.' : 'Phone GPS set as pickup.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not get your location.');
    } finally {
      setLocating(false);
    }
  }

  function onMapPress([longitude, latitude]: [number, number]) {
    if (!mapTarget) return;
    const coordinate = { latitude, longitude };
    if (mapTarget === 'pickup') {
      setPickup(coordinate);
      setPickupLabel('Pinned pickup');
    } else {
      setDestinationPoint(coordinate);
      if (!destination.trim()) setDestination(coordinateLabel(coordinate));
    }
    setMapTarget(null);
    setNotice(`${mapTarget === 'pickup' ? 'Pickup' : 'Destination'} pinned on the map.`);
  }

  async function sendRideRequest() {
    if (props.onRequireAccount) { props.onRequireAccount(); return; }
    setError('');
    setNotice('');
    if (passengerRide) {
      setError('Finish or cancel your active request before creating another one.');
      return;
    }
    if (!pickup) {
      setError('Set pickup with Use GPS or choose it on the map.');
      return;
    }
    if (!destination.trim() || !destinationPoint) {
      setError('Enter a destination name, then choose its exact point on the map.');
      return;
    }
    const amount = Number(fare.replace(/[^\d]/g, ''));
    if (!Number.isInteger(amount) || amount < 50) {
      setError('Enter a fare offer of at least PKR 50.');
      return;
    }
    setSubmitting(true);
    try {
      const rideId = await createRideRequest({
        category: serviceCategory,
        pickup,
        pickupLabel: pickupLabel || coordinateLabel(pickup),
        destination: destinationPoint,
        destinationLabel: destination.trim(),
        fareOffer: amount,
      });
      setPassengerRide(await getRideRequest(rideId));
      setNotice('Request sent. Nearby drivers are being alerted now.');
      setFare('');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not send the ride request.');
    } finally {
      setSubmitting(false);
    }
  }

  async function cancelPassengerRide(reason:string) {
    if (!passengerRide) throw new Error('Refresh your ride before cancelling.');
    const result=await cancelRideRequest(passengerRide.id,reason);
    setPassengerRide(null);setNearbyDrivers([]);setNotice(`Ride cancelled: ${result.reason||reason}`);
  }

  async function toggleDriverOnline() {
    if (props.onRequireAccount) { props.onRequireAccount(); return; }
    setError('');
    setNotice('');
    if (driverOnline) {
      try {
        const location = gps ?? await getGpsPosition();
        await setDriverPresence({ position: location, online: false, categories: [] });
        setDriverOnline(false);
        setNotice('You are offline. New ride offers are paused.');
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : 'Could not go offline.');
      }
      return;
    }
    if (!driverCategories.length) {
      setError('Choose at least one ride type you can take.');
      return;
    }
    try {
      const permission = await requestGpsPermission();
      if (!permission.granted) throw new Error('Allow location access so nearby passengers can find you.');
      const position = await getGpsPosition();
      await setDriverPresence({ position, online: true, categories: driverCategories });
      setGps(position);
      setDriverOnline(true);
      setNotice('You are online. Matching passengers can now see your nearby location.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not go online.');
    }
  }

  async function acceptOffer(rideId: string) {
    if (props.onRequireAccount) { props.onRequireAccount(); return; }
    setAcceptingRideId(rideId);
    setError('');
    try {
      await acceptRideRequest(rideId);
      setDriverRide(await getRideRequest(rideId));
      setRoutes([]);
      setNotice('Ride accepted. Load route options and choose your route.');
      setDriverOffers((current) => current.filter((ride) => ride.id !== rideId));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Another driver may have accepted this ride first.');
      void refreshDriverData(driverOnline, driverCategories);
    } finally {
      setAcceptingRideId('');
    }
  }

  async function showRoutes() {
    if (!driverRide) return;
    setLoadingRoutes(true);
    setError('');
    try {
      setRoutes(await loadRideAlternatives(driverRide));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not load route options.');
    } finally {
      setLoadingRoutes(false);
    }
  }

  async function chooseRoute(route: RideRoute) {
    if (!driverRide) return;
    setSavingRoute(true);
    setError('');
    try {
      await saveSelectedRideRoute(driverRide.id, route);
      setDriverRide(await getRideRequest(driverRide.id));
      setNotice('Route selected and shared with the passenger.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not save the selected route.');
    } finally {
      setSavingRoute(false);
    }
  }

  const routeCoordinates = activeRoute?.coordinates ?? null;

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView style={styles.flex} contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator nestedScrollEnabled>
          {!props.embedded ? <><View style={styles.header}>
            <View style={styles.brandRow}>
              <SafarLogo size={48}/>
              <View><Text style={styles.brand}>SAFAR</Text><Text style={styles.tagline}>Your road, your fare.</Text></View>
            </View>
            <View style={styles.liveBadge}><View style={styles.liveDot} /><Text style={styles.liveBadgeText}>{role === 'driver' && driverOnline ? 'DRIVER ONLINE' : 'LIVE RIDES'}</Text></View>
          </View>

          <View style={styles.accountStrip}>
            <View style={styles.accountInfo}>
              <Text style={styles.accountName} numberOfLines={1}>{props.fullName || props.email}</Text>
              {props.fullName ? <Text style={styles.accountEmail} numberOfLines={1}>{props.email}</Text> : null}
            </View>
            <Pressable accessibilityRole="button" style={styles.accountAction} onPress={props.onOpenProfile}><Text style={styles.accountActionText}>My profile</Text></Pressable>
            <Pressable accessibilityRole="button" style={styles.accountAction} onPress={props.onOpenDashboard}><Text style={styles.accountActionText}>Dashboard / Wallet</Text></Pressable>
            {props.isAdmin ? <Pressable style={styles.accountAction} onPress={props.onOpenAdmin}><Text style={styles.accountActionText}>Admin</Text></Pressable> : null}
            <Pressable style={styles.accountAction} onPress={props.onOpenSecurity}><Text style={styles.accountActionText}>Password</Text></Pressable>
            <Pressable style={styles.accountAction} onPress={props.onSignOut}><Text style={styles.accountActionText}>Sign out</Text></Pressable>
          </View>

          </> : null}
          {!props.embedded && props.canDrive ? (
            <View style={styles.roleSwitch}>
              <Pressable style={[styles.roleButton, role === 'passenger' && styles.roleActive]} onPress={() => void changeRole('passenger')}><Text style={[styles.roleText, role === 'passenger' && styles.roleTextActive]}>Passenger</Text></Pressable>
              <Pressable style={[styles.roleButton, role === 'driver' && styles.roleActive]} onPress={() => void changeRole('driver')}><Text style={[styles.roleText, role === 'driver' && styles.roleTextActive]}>Driver</Text></Pressable>
            </View>
          ) : !props.embedded && role === 'passenger' ? (
            <Pressable style={styles.driverAccessCard} onPress={props.onOpenDriver}>
              <View style={styles.flexCopy}>
                <Text style={styles.driverAccessTitle}>{props.driverStatus === 'pending' ? 'Driver application pending' : props.driverStatus === 'rejected' ? 'Driver application needs changes' : 'Drive with SAFAR'}</Text>
                <Text style={styles.driverAccessSub}>{props.driverStatus === 'pending' ? 'Tap to view your review status.' : props.driverStatus === 'rejected' ? 'Tap to update your application.' : 'Get verified to receive nearby ride requests.'}</Text>
                {props.driverStatusError ? <Text style={styles.smallError}>Driver status could not refresh.</Text> : null}
              </View>
              <Text style={styles.arrow}>→</Text>
            </Pressable>
          ) : null}

          <View style={styles.mapHeading}>
            <View><Text style={styles.sectionTitle}>{mapTarget ? `Tap map to set ${mapTarget}` : role === 'driver' ? 'Nearby ride area' : 'Pickup and destination'}</Text><Text style={styles.sectionSub}>{role === 'passenger' && passengerRide?.status === 'open' ? `${nearbyDrivers.length} nearby drivers · locations refresh live` : 'Open map, tap to place a pickup or destination pin'}</Text></View>
            {<Pressable style={styles.gpsButton} onPress={() => void locateMe()} disabled={locating}>{locating ? <ActivityIndicator size="small" color="#FFFFFF" /> : <Text style={styles.gpsIcon}>⌖</Text>}<Text style={styles.gpsButtonText}>{locating ? 'Finding' : 'Use GPS'}</Text></Pressable>}
          </View>

          {(role==='driver'?driverRide:passengerRide)?<SafarMap center={mapCenter} points={mapPoints} routeCoordinates={routeCoordinates} onMapPress={onMapPress} />:<JourneyMap pickup={pickup?[pickup.longitude,pickup.latitude]:null} drop={destinationPoint?[destinationPoint.longitude,destinationPoint.latitude]:null} driver={role==='driver'&&gps?[gps.longitude,gps.latitude]:null} onMapPress={onMapPress}/>}
          <View style={styles.mapMeta}><View style={styles.mapLegend}><View style={[styles.legendDot, { backgroundColor: '#147858' }]} /><Text style={styles.mapMetaText}>Pickup</Text><View style={[styles.legendDot, { backgroundColor: '#EB9F4D' }]} /><Text style={styles.mapMetaText}>Destination</Text><View style={[styles.legendDot, { backgroundColor: '#3878C4' }]} /><Text style={styles.mapMetaText}>Drivers</Text></View><Text style={styles.mapCredit}>© OpenStreetMap</Text></View>

          {role === 'passenger' ? (
            passengerRide ? (
              <View style={styles.card}>
                <Text style={styles.cardEyebrow}>YOUR RIDE REQUEST</Text>
                <Text style={styles.cardTitle}>{passengerRide.status === 'open' ? 'Looking for nearby drivers' : 'A driver accepted your ride'}</Text>
                <Text style={styles.rideSummary}>{passengerRide.pickup_label}  →  {passengerRide.destination_label}</Text>
                <View style={styles.summaryRow}><Text style={styles.summaryText}>{SERVICE_CATEGORIES.find((item) => item.id === passengerRide.service_category)?.label}</Text><Text style={styles.summaryText}>{money(passengerRide.fare_offer)}</Text></View>
                {passengerRide.status === 'open' ? <Text style={styles.cardFootnote}>{nearbyDrivers.length ? `${nearbyDrivers.length} matching driver${nearbyDrivers.length === 1 ? '' : 's'} shown on the map. Drivers have been alerted.` : 'Your request is live. Nearby drivers will appear here when they come online.'}</Text> : null}
                {passengerRide.status === 'accepted' ? <Text style={styles.cardFootnote}>{passengerRide.route_geometry ? `Driver selected a route · ${formatDistance(passengerRide.route_distance_m ?? 0)} · ${formatDuration(passengerRide.route_duration_s ?? 0)}` : 'Your driver is choosing a route.'}</Text> : null}
                {passengerRide.status === 'accepted' ? <DriverContactCard key={`${passengerRide.id}:${passengerRide.driver_id}`} ride={passengerRide} /> : null}
                {['open','accepted'].includes(passengerRide.status)?<CancelRideForm onCancel={cancelPassengerRide} disabled={submitting}/>:null}
              </View>
            ) : (
              <View style={styles.card}>
                <Text style={styles.cardEyebrow}>BOOK A RIDE</Text>
                <Text style={styles.cardTitle}>Where should we pick you up?</Text>
                <View style={styles.pickupRow}>
                  <View style={styles.routeDots}><View style={styles.routeDotStart} /><View style={styles.routeLine} /><View style={styles.routeDotEnd} /></View>
                  <View style={styles.routeFields}>
                    <View style={styles.locationField}>
                      <Text style={styles.fieldLabel}>PICKUP</Text>
                      <Text style={styles.pickupValue}>{pickup ? pickupLabel || coordinateLabel(pickup) : 'Use GPS or choose on map'}</Text>
                      <Pressable onPress={() => { setMapTarget('pickup'); setNotice('Tap the map to place your pickup point.'); }}><Text style={styles.mapPickAction}>Choose pickup on map</Text></Pressable>
                    </View>
                    <View style={styles.fieldDivider} />
                    <View style={styles.locationField}>
                      <Text style={styles.fieldLabel}>DESTINATION</Text>
                      <TextInput value={destination} onChangeText={(value) => { setDestination(value); setDestinationPoint(null); }} placeholder="Area, street or landmark" placeholderTextColor="#9BA49B" style={styles.destinationInput} returnKeyType="done" />
                      <Pressable onPress={() => { setMapTarget('destination'); setNotice('Tap the map to pin the exact destination.'); }}><Text style={styles.mapPickAction}>{destinationPoint ? `Pinned at ${coordinateLabel(destinationPoint)}` : 'Choose destination on map'}</Text></Pressable>
                    </View>
                  </View>
                </View>

                <Text style={styles.offerLabel}>Choose your ride</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.categoryRow}>
                  {SERVICE_CATEGORIES.map((category) => (
                    <Pressable key={category.id} style={[styles.categoryCard, serviceCategory === category.id && styles.categoryCardActive]} onPress={() => setServiceCategory(category.id)}>
                      <Text style={styles.categoryIcon}>{category.icon}</Text><Text style={[styles.categoryName, serviceCategory === category.id && styles.categoryNameActive]}>{category.label}</Text><Text style={styles.categoryDetail}>{category.detail}</Text>
                    </Pressable>
                  ))}
                </ScrollView>

                <View style={styles.offerLabelRow}><Text style={styles.offerLabel}>Your fare offer</Text><Text style={styles.offerHint}>Discuss with the driver</Text></View>
                <View style={styles.fareInputWrap}><Text style={styles.currency}>PKR</Text><TextInput value={fare} onChangeText={setFare} keyboardType="number-pad" placeholder="0" placeholderTextColor="#9BA49B" style={styles.fareInput} maxLength={7} /><Text style={styles.fareSuffix}>OFFER</Text></View>
                <Pressable style={[styles.primaryButton, submitting && styles.buttonDisabled]} onPress={() => void sendRideRequest()} disabled={submitting}>
                  {submitting ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.primaryButtonText}>Find nearby drivers <Text style={styles.buttonArrow}>→</Text></Text>}
                </Pressable>
                <Text style={styles.cardFootnote}>Drivers near your pickup will see the request and can accept it. Select both points on the map for an accurate route.</Text>
              </View>
            )
          ) : props.canDrive ? (
            <View style={styles.card}>
              <Text style={styles.cardEyebrow}>DRIVER MODE</Text>
              <Text style={styles.cardTitle}>{driverOnline ? 'You are visible to passengers' : 'Go online for nearby rides'}</Text>
              <Text style={styles.driverCopy}>Your location updates while SAFAR stays open. Only passengers with a nearby matching request can see your approximate location.</Text>
              <Text style={styles.offerLabel}>Ride types you can take</Text>
              <View style={styles.driverCategoryWrap}>
                {allowedDriverCategories.map((categoryId) => {
                  const category = SERVICE_CATEGORIES.find((item) => item.id === categoryId);
                  if (!category) return null;
                  const selected = driverCategories.includes(categoryId);
                  return <Pressable key={categoryId} style={[styles.driverCategory, selected && styles.driverCategoryActive]} onPress={() => setDriverCategories((current) => selected ? current.filter((item) => item !== categoryId) : [...current, categoryId])}><Text style={[styles.driverCategoryText, selected && styles.driverCategoryTextActive]}>{category.label}</Text></Pressable>;
                })}
              </View>
              <Pressable style={[styles.primaryButton, driverOnline && styles.offlineButton]} onPress={() => void toggleDriverOnline()}>
                <Text style={styles.primaryButtonText}>{driverOnline ? 'Go offline' : 'Go online and receive rides'}</Text>
              </Pressable>

              {driverRide ? (
                <View style={styles.activeRideBox}>
                  <Text style={styles.activeRideEyebrow}>ACCEPTED RIDE · CHOOSE ROUTE</Text>
                  <Text style={styles.rideSummary}>{driverRide.pickup_label}  →  {driverRide.destination_label}</Text>
                  <Text style={styles.summaryText}>{money(driverRide.fare_offer)} · {SERVICE_CATEGORIES.find((item) => item.id === driverRide.service_category)?.label}</Text>
                  {driverRide.route_geometry ? <Text style={styles.successText}>Route shared with passenger · {formatDistance(driverRide.route_distance_m ?? 0)} · {formatDuration(driverRide.route_duration_s ?? 0)}</Text> : null}
                  <Pressable style={styles.outlineButton} onPress={() => void showRoutes()} disabled={loadingRoutes || savingRoute}>
                    {loadingRoutes ? <ActivityIndicator color="#276446" /> : <Text style={styles.outlineButtonText}>{driverRide.route_geometry ? 'Choose another route' : 'Load route options'}</Text>}
                  </Pressable>
                  {routes.map((route, index) => (
                    <Pressable key={`${route.distance}-${route.duration}-${index}`} style={styles.routeOption} onPress={() => void chooseRoute(route)} disabled={savingRoute}>
                      <View style={styles.flexCopy}><Text style={styles.routeOptionTitle}>Route {index + 1}{index === 0 ? ' · Fastest' : ''}</Text><Text style={styles.routeOptionMeta}>{formatDistance(route.distance)} · {formatDuration(route.duration)}</Text></View>
                      <Text style={styles.routeOptionAction}>{savingRoute ? 'Saving…' : 'Select →'}</Text>
                    </Pressable>
                  ))}
                </View>
              ) : null}

              {driverOnline && !driverRide ? (
                <View style={styles.offersSection}>
                  <View style={styles.offerHeading}><Text style={styles.offerLabel}>Nearby ride requests</Text><View style={styles.offerCount}><Text style={styles.offerCountText}>{driverOffers.length}</Text></View></View>
                  {driverOffers.length ? driverOffers.map((ride) => (
                    <View key={ride.id} style={styles.offerCard}>
                      <Text style={styles.offerRideTitle}>{SERVICE_CATEGORIES.find((item) => item.id === ride.service_category)?.label} · {money(ride.fare_offer)}</Text>
                      <Text style={styles.offerLocation} numberOfLines={1}>Pickup · {ride.pickup_label}</Text>
                      <Text style={styles.offerLocation} numberOfLines={1}>To · {ride.destination_label}</Text>
                      <Pressable style={styles.acceptButton} onPress={() => void acceptOffer(ride.id)} disabled={acceptingRideId === ride.id}>
                        {acceptingRideId === ride.id ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.acceptButtonText}>Accept ride</Text>}
                      </Pressable>
                    </View>
                  )) : <Text style={styles.emptyQueue}>Waiting for nearby passengers. New requests will appear here while you are online.</Text>}
                </View>
              ) : null}
            </View>
          ) : (
            <View style={styles.card}>
              <Text style={styles.cardEyebrow}>DRIVER ACCOUNT</Text>
              <Text style={styles.cardTitle}>{props.driverStatus === 'pending' ? 'Your application is being reviewed' : 'Start driving with SAFAR'}</Text>
              <Text style={styles.driverCopy}>{props.driverStatus === 'pending'
                ? 'You can go online and receive ride requests after your driver details are approved.'
                : props.driverStatus === 'rejected'
                  ? 'Update your application details and submit them for review again.'
                  : 'Submit your identity, licence, and vehicle details to get verified.'}</Text>
              <Pressable style={styles.primaryButton} onPress={props.onOpenDriver}>
                <Text style={styles.primaryButtonText}>{props.driverStatus === 'pending' ? 'View application status' : props.driverStatus === 'rejected' ? 'Update driver application' : 'Continue driver verification'}</Text>
              </Pressable>
            </View>
          )}

          {mapTarget ? <View style={styles.pinNotice}><Text style={styles.pinNoticeText}>Tap anywhere on the map to set your {mapTarget} point.</Text><Pressable onPress={() => setMapTarget(null)}><Text style={styles.cancelPin}>Cancel</Text></Pressable></View> : null}
          {notice ? <View style={styles.notice}><Text style={styles.noticeText}>{notice}</Text></View> : null}
          {error ? <View style={styles.errorNotice}><Text style={styles.errorNoticeText}>{error}</Text></View> : null}

          <View style={styles.privacyNote}><Text style={styles.privacyIcon}>◇</Text><Text style={styles.privacyText}>Driver locations are approximate and visible only to passengers with a matching open request nearby. Location sharing runs only while a verified driver is online in SAFAR.</Text></View>
          <Text style={styles.buildNote}>Live matching uses Supabase Realtime · Map data © OpenStreetMap contributors</Text>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, minHeight:0, overflow:'hidden', backgroundColor: '#F4F5EF' },
  flex: { flex: 1, minHeight:0 },
  page: { paddingHorizontal: 20, paddingBottom: 44, gap: 13 },
  header: { minHeight: 66, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  brandMark: { width: 40, height: 40, borderRadius: 14, backgroundColor: '#15775B', alignItems: 'center', justifyContent: 'center' },
  brandMarkText: { color: '#FFFFFF', fontSize: 24, fontWeight: '900', fontStyle: 'italic' },
  brand: { color: '#17352A', fontSize: 19, fontWeight: '900', letterSpacing: 2.6 },
  tagline: { marginTop: 1, color: '#7C887E', fontSize: 11, fontWeight: '500' },
  liveBadge: { flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 10, paddingVertical: 8, borderRadius: 20, backgroundColor: '#E3EEE6' },
  liveDot: { width: 8, height: 8, borderRadius: 5, backgroundColor: '#218A63' },
  liveBadgeText: { color: '#327653', fontSize: 9, fontWeight: '800', letterSpacing: 0.5 },
  accountStrip: { minHeight: 48, flexDirection: 'row', flexWrap:'wrap', alignItems: 'center', gap: 7, padding: 7, paddingLeft: 12, borderRadius: 14, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E8ECE5' },
  accountInfo: { flex: 1, minWidth: 0 },
  accountName: { color: '#33473A', fontSize: 11, fontWeight: '800' },
  accountEmail: { marginTop: 2, color: '#8B968C', fontSize: 9 },
  accountAction: { paddingHorizontal: 9, paddingVertical: 8, borderRadius: 9, backgroundColor: '#F0F4EF' },
  accountActionText: { color: '#3A654A', fontSize: 9, fontWeight: '800' },
  roleSwitch: { flexDirection: 'row', padding: 4, borderRadius: 15, backgroundColor: '#E9ECE5' },
  roleButton: { flex: 1, alignItems: 'center', paddingVertical: 11, borderRadius: 11 },
  roleActive: { backgroundColor: '#FFFFFF', shadowColor: '#2B3E32', shadowOpacity: 0.08, shadowRadius: 6, elevation: 2 },
  roleText: { color: '#788378', fontSize: 13, fontWeight: '700' },
  roleTextActive: { color: '#1A4D39' },
  driverAccessCard: { minHeight: 70, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 15, paddingVertical: 12, borderRadius: 15, borderWidth: 1, borderColor: '#DCE8DC', backgroundColor: '#FFFFFF' },
  flexCopy: { flex: 1, minWidth: 0 },
  driverAccessTitle: { color: '#2F4B38', fontSize: 12, fontWeight: '800' },
  driverAccessSub: { marginTop: 4, color: '#7C897D', fontSize: 10, lineHeight: 14 },
  smallError: { marginTop: 3, color: '#A35744', fontSize: 9 },
  arrow: { color: '#24835F', fontSize: 19, fontWeight: '700' },
  mapHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 1 },
  sectionTitle: { color: '#1F352A', fontSize: 17, fontWeight: '800' },
  sectionSub: { marginTop: 3, maxWidth: 245, color: '#8A958A', fontSize: 10 },
  gpsButton: { minWidth: 94, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 9, backgroundColor: '#173F30' },
  gpsIcon: { color: '#FFFFFF', fontSize: 17, fontWeight: '700' },
  gpsButtonText: { color: '#FFFFFF', fontSize: 11, fontWeight: '800' },
  mapMeta: { marginTop: -6, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  mapLegend: { flexDirection: 'row', gap: 5, alignItems: 'center' },
  legendDot: { width: 7, height: 7, borderRadius: 5, marginLeft: 3 },
  mapMetaText: { color: '#728074', fontSize: 9 },
  mapCredit: { color: '#9AA297', fontSize: 8 },
  card: { padding: 17, borderRadius: 21, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#EAEEE7' },
  cardEyebrow: { color: '#658473', fontSize: 9, fontWeight: '900', letterSpacing: 1.2 },
  cardTitle: { marginTop: 5, color: '#193528', fontSize: 19, fontWeight: '800' },
  pickupRow: { flexDirection: 'row', marginTop: 14, minHeight: 150 },
  routeDots: { width: 22, alignItems: 'center', paddingTop: 8, paddingBottom: 32 },
  routeDotStart: { width: 10, height: 10, borderRadius: 6, backgroundColor: '#17815F', borderWidth: 2, borderColor: '#D8EAE0' },
  routeLine: { flex: 1, width: 1, borderLeftWidth: 1, borderColor: '#C7D3C9', borderStyle: 'dashed' },
  routeDotEnd: { width: 10, height: 10, borderRadius: 2, backgroundColor: '#EB9F4D' },
  routeFields: { flex: 1, marginLeft: 5 },
  locationField: { flex: 1, justifyContent: 'center', paddingVertical: 4 },
  fieldLabel: { color: '#89958A', fontSize: 9, fontWeight: '800', letterSpacing: 0.9 },
  pickupValue: { marginTop: 4, color: '#405248', fontSize: 12, fontWeight: '600' },
  destinationInput: { marginTop: 3, padding: 0, color: '#243A2E', fontSize: 13, fontWeight: '600' },
  mapPickAction: { marginTop: 5, color: '#287454', fontSize: 10, fontWeight: '800' },
  fieldDivider: { height: 1, backgroundColor: '#EDF0EA' },
  offerLabel: { color: '#405248', fontSize: 12, fontWeight: '700' },
  categoryRow: { gap: 8, paddingVertical: 9 },
  categoryCard: { width: 108, minHeight: 82, padding: 10, borderRadius: 14, borderWidth: 1, borderColor: '#E7ECE5', backgroundColor: '#FBFCF9' },
  categoryCardActive: { borderColor: '#84B69A', backgroundColor: '#E7F2E9' },
  categoryIcon: { fontSize: 18 },
  categoryName: { marginTop: 5, color: '#66766B', fontSize: 10, fontWeight: '800' },
  categoryNameActive: { color: '#1F6345' },
  categoryDetail: { marginTop: 2, color: '#9AA49B', fontSize: 8 },
  offerLabelRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 7 },
  offerHint: { color: '#A1AAA0', fontSize: 9 },
  fareInputWrap: { height: 48, flexDirection: 'row', alignItems: 'center', marginTop: 8, paddingHorizontal: 12, borderRadius: 12, borderWidth: 1, borderColor: '#E7ECE5', backgroundColor: '#FBFCF9' },
  currency: { color: '#648274', fontSize: 11, fontWeight: '900' },
  fareInput: { flex: 1, marginLeft: 10, paddingVertical: 8, color: '#183C2D', fontSize: 18, fontWeight: '800' },
  fareSuffix: { color: '#A3ADA4', fontSize: 8, fontWeight: '900', letterSpacing: 1 },
  primaryButton: { minHeight: 48, marginTop: 13, borderRadius: 13, backgroundColor: '#147858', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14 },
  offlineButton: { backgroundColor: '#6B756D' },
  buttonDisabled: { opacity: 0.65 },
  primaryButtonText: { color: '#FFFFFF', fontSize: 12, fontWeight: '800', textAlign: 'center' },
  buttonArrow: { fontSize: 16, fontWeight: '500' },
  cardFootnote: { marginTop: 9, textAlign: 'center', color: '#96A197', fontSize: 9, lineHeight: 14 },
  rideSummary: { marginTop: 10, color: '#34483A', fontSize: 12, lineHeight: 18, fontWeight: '700' },
  summaryRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 7 },
  summaryText: { color: '#708075', fontSize: 10, fontWeight: '700' },
  outlineButton: { minHeight: 41, alignItems: 'center', justifyContent: 'center', marginTop: 12, borderRadius: 11, borderWidth: 1, borderColor: '#D4E2D8' },
  outlineButtonText: { color: '#276446', fontSize: 11, fontWeight: '800' },
  driverCopy: { marginTop: 8, marginBottom: 14, color: '#78857A', fontSize: 11, lineHeight: 17 },
  driverCategoryWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginTop: 9 },
  driverCategory: { paddingHorizontal: 11, paddingVertical: 9, borderRadius: 10, borderWidth: 1, borderColor: '#E1E8E0', backgroundColor: '#FBFCF9' },
  driverCategoryActive: { borderColor: '#90B89D', backgroundColor: '#E7F2E9' },
  driverCategoryText: { color: '#778579', fontSize: 10, fontWeight: '700' },
  driverCategoryTextActive: { color: '#286547' },
  activeRideBox: { marginTop: 16, padding: 13, borderRadius: 13, backgroundColor: '#F5F8F3', borderWidth: 1, borderColor: '#E2EAE0' },
  activeRideEyebrow: { color: '#317653', fontSize: 9, fontWeight: '900', letterSpacing: 0.6 },
  successText: { marginTop: 8, color: '#28744E', fontSize: 10, fontWeight: '700' },
  routeOption: { minHeight: 55, flexDirection: 'row', alignItems: 'center', marginTop: 8, padding: 10, borderRadius: 10, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E3E9E1' },
  routeOptionTitle: { color: '#31483A', fontSize: 11, fontWeight: '800' },
  routeOptionMeta: { marginTop: 3, color: '#829084', fontSize: 9 },
  routeOptionAction: { color: '#287451', fontSize: 10, fontWeight: '900' },
  offersSection: { marginTop: 17 },
  offerHeading: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  offerCount: { minWidth: 21, height: 21, paddingHorizontal: 6, borderRadius: 11, backgroundColor: '#E4ECE5', alignItems: 'center', justifyContent: 'center' },
  offerCountText: { color: '#317451', fontSize: 9, fontWeight: '900' },
  offerCard: { marginTop: 9, padding: 12, borderRadius: 13, backgroundColor: '#FBFCF9', borderWidth: 1, borderColor: '#E7ECE5' },
  offerRideTitle: { color: '#284B38', fontSize: 12, fontWeight: '900' },
  offerLocation: { marginTop: 5, color: '#738176', fontSize: 10 },
  acceptButton: { minHeight: 39, alignItems: 'center', justifyContent: 'center', marginTop: 10, borderRadius: 10, backgroundColor: '#147858' },
  acceptButtonText: { color: '#FFFFFF', fontSize: 11, fontWeight: '800' },
  emptyQueue: { marginTop: 9, color: '#919B91', fontSize: 10, lineHeight: 16 },
  pinNotice: { flexDirection: 'row', justifyContent: 'space-between', gap: 8, padding: 11, borderRadius: 11, backgroundColor: '#FDF2DD' },
  pinNoticeText: { flex: 1, color: '#725728', fontSize: 10, lineHeight: 15, fontWeight: '700' },
  cancelPin: { color: '#8D6425', fontSize: 10, fontWeight: '900' },
  notice: { paddingHorizontal: 13, paddingVertical: 11, borderRadius: 11, backgroundColor: '#E6EFE8' },
  noticeText: { color: '#345B43', fontSize: 10, lineHeight: 15, fontWeight: '600' },
  errorNotice: { paddingHorizontal: 13, paddingVertical: 11, borderRadius: 11, backgroundColor: '#FBEDE9' },
  errorNoticeText: { color: '#9A4D3D', fontSize: 10, lineHeight: 15, fontWeight: '700' },
  privacyNote: { flexDirection: 'row', gap: 8, padding: 12, borderRadius: 12, backgroundColor: '#ECEFE9' },
  privacyIcon: { color: '#31825E', fontSize: 16, fontWeight: '900' },
  privacyText: { flex: 1, color: '#78847A', fontSize: 9, lineHeight: 14 },
  buildNote: { textAlign: 'center', marginTop: 2, color: '#A5ADA4', fontSize: 8, fontWeight: '700' },
});
