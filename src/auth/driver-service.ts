import { File as ExpoFile } from 'expo-file-system';
import type { ImagePickerAsset } from 'expo-image-picker';
import { Platform } from 'react-native';
import type { DriverApplication, DriverApplicationInput } from './types';
import { supabase } from './supabase';
import { normalizeWhatsAppNumber } from '../lib/driver-contact';

export const DRIVER_DOCUMENTS = {
  driver_photo: 'driver-photo',
  cnic_front: 'cnic-front',
  cnic_back: 'cnic-back',
  license_photo: 'license-photo',
} as const;

export type DriverDocumentKind = keyof typeof DRIVER_DOCUMENTS;
export type DriverDocumentSelection = Record<DriverDocumentKind, ImagePickerAsset | null>;
export type DriverDocumentUrls = Record<DriverDocumentKind, string | null>;
const DRIVER_DOCUMENT_BUCKET = 'safar-driver-verification';

function requireSupabase() {
  if (!supabase) throw new Error('Connect the separate SAFAR Supabase project before using this feature.');
  return supabase;
}

function backendError(error: unknown): Error {
  if (error && typeof error === 'object') {
    const fields = error as { message?: unknown; hint?: unknown; code?: unknown };
    const message = typeof fields.message === 'string' ? fields.message : 'Supabase request failed.';
    if (fields.code === 'PGRST202' || fields.code === '42883') {
      return new Error(`SAFAR database migration is missing or out of date. In Supabase SQL Editor, run supabase/migrations/20261120000000_safar_driver_documents_and_areas.sql. (${message})`);
    }
    const hint = typeof fields.hint === 'string' && fields.hint ? ` ${fields.hint}` : '';
    return new Error(`${message}${hint}`);
  }
  return error instanceof Error ? error : new Error('Supabase request failed.');
}

async function uploadBody(asset: ImagePickerAsset): Promise<Blob | Uint8Array> {
  if (Platform.OS === 'web') {
    if (asset.file) return asset.file;
    const response = await fetch(asset.uri);
    if (!response.ok) throw new Error('The selected photo could not be read by the browser. Please select it again.');
    return response.blob();
  }
  return new ExpoFile(asset.uri).bytes();
}

function imageMimeType(asset: ImagePickerAsset) {
  const mimeType = asset.mimeType || asset.file?.type;
  if (mimeType?.startsWith('image/')) return mimeType;
  const extension = (asset.fileName ?? asset.uri).split('.').pop()?.toLowerCase();
  if (extension === 'png') return 'image/png';
  if (extension === 'webp') return 'image/webp';
  if (extension === 'heic' || extension === 'heif') return 'image/heic';
  return 'image/jpeg';
}

export async function getMyDriverApplication(userId: string) {
  const client = requireSupabase();
  const { data, error } = await client
    .from('driver_applications')
    .select('*')
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw backendError(error);
  return data as DriverApplication | null;
}

export async function submitDriverApplication(
  input: DriverApplicationInput,
  userId: string,
  documents: DriverDocumentSelection,
  existingApplication: DriverApplication | null,
) {
  const client = requireSupabase();
  const phone = normalizeWhatsAppNumber(input.phone);
  if (!phone) throw new Error('Enter a valid WhatsApp number, such as 03xx xxxxxxx or a number with its country code.');
  const existingPaths: Record<DriverDocumentKind, string | null> = {
    driver_photo: existingApplication?.driver_photo_path ?? null,
    cnic_front: existingApplication?.cnic_front_path ?? null,
    cnic_back: existingApplication?.cnic_back_path ?? null,
    license_photo: existingApplication?.license_photo_path ?? null,
  };

  for (const kind of Object.keys(DRIVER_DOCUMENTS) as DriverDocumentKind[]) {
    const asset = documents[kind];
    if (!asset && !existingPaths[kind]) {
      throw new Error('Please add the driver photo, CNIC front and back, and driving licence photo.');
    }
    if (!asset) continue;
    if (asset.fileSize && asset.fileSize > 10 * 1024 * 1024) {
      throw new Error('Each verification photo must be smaller than 10 MB. Choose a smaller image and try again.');
    }
    const path = `${userId}/${DRIVER_DOCUMENTS[kind]}`;
    const { error: uploadError } = await client.storage
      .from(DRIVER_DOCUMENT_BUCKET)
      .upload(path, await uploadBody(asset), {
        contentType: imageMimeType(asset),
        cacheControl: '0',
        upsert: true,
      });
    if (uploadError) throw backendError(uploadError);
  }

  const { error } = await client.rpc('submit_driver_application', {
    p_full_name: input.full_name,
    p_phone: `+${phone}`,
    p_national_id: input.national_id,
    p_license_number: input.license_number,
    p_vehicle_type: input.vehicle_type,
    p_vehicle_make: input.vehicle_make,
    p_vehicle_model: input.vehicle_model,
    p_vehicle_color: input.vehicle_color,
    p_plate_number: input.plate_number,
    p_service_city: input.service_city,
    p_service_areas: input.service_areas,
  });
  if (error) throw backendError(error);
}

export async function getPendingDriverApplications() {
  const client = requireSupabase();
  const { data, error } = await client
    .from('driver_applications')
    .select('*')
    .eq('status', 'pending')
    .order('created_at', { ascending: true });
  if (error) throw backendError(error);
  return (data ?? []) as DriverApplication[];
}

export async function getDriverDocumentUrls(application: DriverApplication): Promise<DriverDocumentUrls> {
  const client = requireSupabase();
  const paths: Record<DriverDocumentKind, string | null> = {
    driver_photo: application.driver_photo_path,
    cnic_front: application.cnic_front_path,
    cnic_back: application.cnic_back_path,
    license_photo: application.license_photo_path,
  };
  const entries = await Promise.all((Object.keys(paths) as DriverDocumentKind[]).map(async (kind) => {
    const path = paths[kind];
    if (!path) return [kind, null] as const;
    const { data, error } = await client.storage.from(DRIVER_DOCUMENT_BUCKET).createSignedUrl(path, 300);
    if (error) throw backendError(error);
    return [kind, data.signedUrl] as const;
  }));
  return Object.fromEntries(entries) as DriverDocumentUrls;
}

export async function reviewDriverApplication(
  applicationId: string,
  decision: 'approved' | 'rejected',
  note: string,
) {
  const client = requireSupabase();
  const { error } = await client.rpc('review_driver_application', {
    p_application_id: applicationId,
    p_decision: decision,
    p_admin_note: note.trim() || null,
  });
  if (error) throw backendError(error);
}
