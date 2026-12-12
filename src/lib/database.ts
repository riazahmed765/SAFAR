import * as SQLite from 'expo-sqlite';

export type TripDraft = {
  id: string;
  createdAt: number;
  pickupLatitude: number | null;
  pickupLongitude: number | null;
  pickupLabel: string;
  destination: string;
  fareOffer: number;
  status: 'saved_offline' | 'waiting_for_sync';
};

let databasePromise: Promise<SQLite.SQLiteDatabase> | undefined;

export function getDatabase() {
  databasePromise ??= SQLite.openDatabaseAsync('safar.db').then(async (database) => {
    await database.execAsync(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS trip_drafts (
        id TEXT PRIMARY KEY NOT NULL,
        created_at INTEGER NOT NULL,
        pickup_latitude REAL,
        pickup_longitude REAL,
        pickup_label TEXT NOT NULL,
        destination TEXT NOT NULL,
        fare_offer INTEGER NOT NULL,
        status TEXT NOT NULL
      );
    `);
    return database;
  });
  return databasePromise;
}

export async function saveTripDraft(
  draft: Omit<TripDraft, 'id' | 'createdAt'>,
): Promise<TripDraft> {
  const database = await getDatabase();
  const saved: TripDraft = {
    ...draft,
    id: `trip-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    createdAt: Date.now(),
  };
  await database.runAsync(
    `INSERT INTO trip_drafts
      (id, created_at, pickup_latitude, pickup_longitude, pickup_label, destination, fare_offer, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    saved.id,
    saved.createdAt,
    saved.pickupLatitude,
    saved.pickupLongitude,
    saved.pickupLabel,
    saved.destination,
    saved.fareOffer,
    saved.status,
  );
  return saved;
}

export async function getTripDrafts(): Promise<TripDraft[]> {
  const database = await getDatabase();
  const rows = await database.getAllAsync<{
    id: string;
    created_at: number;
    pickup_latitude: number | null;
    pickup_longitude: number | null;
    pickup_label: string;
    destination: string;
    fare_offer: number;
    status: TripDraft['status'];
  }>('SELECT * FROM trip_drafts ORDER BY created_at DESC LIMIT 20');
  return rows.map((row) => ({
    id: row.id,
    createdAt: row.created_at,
    pickupLatitude: row.pickup_latitude,
    pickupLongitude: row.pickup_longitude,
    pickupLabel: row.pickup_label,
    destination: row.destination,
    fareOffer: row.fare_offer,
    status: row.status,
  }));
}
