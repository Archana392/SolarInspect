import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { del, put } from '@vercel/blob';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');

export const UPLOADS_ROOT_DIR = path.resolve(PROJECT_ROOT, 'uploads');
export const INSPECTIONS_UPLOAD_DIR = path.resolve(UPLOADS_ROOT_DIR, 'inspections');
export const MAX_IMAGE_BYTES = 12 * 1024 * 1024;

const DATA_URL_REGEX = /^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=]+)$/;

export function isBlobStorageConfigured(): boolean {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN?.trim());
}

export async function ensureUploadDirectories(): Promise<void> {
  if (isBlobStorageConfigured()) {
    return;
  }
  await fs.mkdir(INSPECTIONS_UPLOAD_DIR, { recursive: true });
}

function sanitizeFilenameToken(raw: string): string {
  const cleaned = raw.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64);
  return cleaned || `ins_${Date.now()}`;
}

export function isValidVercelBlobUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'https:') return false;
    return (
      parsed.hostname.endsWith('.blob.vercel-storage.com') ||
      parsed.hostname.endsWith('.public.blob.vercel-storage.com')
    );
  } catch {
    return false;
  }
}

export function isPersistedOrBundledImagePath(value: string): boolean {
  if (!value) return false;
  if (isValidVercelBlobUrl(value)) {
    return true;
  }
  if (value.includes('..') || value.includes('\\')) {
    return false;
  }
  return (
    value.startsWith('/uploads/inspections/') ||
    value.startsWith('/src/assets/images/')
  );
}

/**
 * Validates an incoming image payload (either an already-persisted local/Blob URL
 * or a base64 data URL). Uploads new images to Vercel Blob when
 * BLOB_READ_WRITE_TOKEN is set, or falls back to local disk under uploads/inspections/.
 */
export async function persistInspectionImage(
  imageInput: string,
  inspectionId: string,
  variant: 'el' | 'cam'
): Promise<{
  publicUrl: string;
  createdDiskPath: string | null;
  createdBlobUrl: string | null;
}> {
  const trimmed = imageInput.trim();
  if (isPersistedOrBundledImagePath(trimmed)) {
    return { publicUrl: trimmed, createdDiskPath: null, createdBlobUrl: null };
  }

  const match = trimmed.match(DATA_URL_REGEX);
  if (!match) {
    const err = new Error(
      `Invalid ${variant} image payload. Expected a base64 JPG, PNG, or WEBP data URL or valid upload path.`
    ) as Error & { statusCode?: number };
    err.statusCode = 400;
    throw err;
  }

  const rawSubtype = match[1];
  const subtype = rawSubtype === 'jpeg' || rawSubtype === 'jpg' ? 'jpg' : rawSubtype;
  const contentType = rawSubtype === 'jpg' ? 'image/jpeg' : `image/${rawSubtype}`;
  const buffer = Buffer.from(match[2], 'base64');

  if (buffer.length === 0) {
    const err = new Error('Uploaded image payload is empty.') as Error & {
      statusCode?: number;
    };
    err.statusCode = 400;
    throw err;
  }

  if (buffer.length > MAX_IMAGE_BYTES) {
    const err = new Error(
      'Image size exceeds the 12 MB limit. Please upload a smaller image.'
    ) as Error & { statusCode?: number };
    err.statusCode = 413;
    throw err;
  }

  const safeId = sanitizeFilenameToken(inspectionId);
  const fileName = `${safeId}-${variant}-${Date.now()}.${subtype}`;

  const blobToken = process.env.BLOB_READ_WRITE_TOKEN?.trim();
  if (blobToken) {
    const blob = await put(`inspections/${fileName}`, buffer, {
      access: 'public',
      contentType,
      addRandomSuffix: true,
      token: blobToken,
    });

    return {
      publicUrl: blob.url,
      createdDiskPath: null,
      createdBlobUrl: blob.url,
    };
  }

  if (process.env.VERCEL) {
    const err = new Error(
      'BLOB_READ_WRITE_TOKEN is not configured. Vercel serverless deployments require Vercel Blob storage for uploaded images.'
    ) as Error & { statusCode?: number };
    err.statusCode = 503;
    throw err;
  }

  await fs.mkdir(INSPECTIONS_UPLOAD_DIR, { recursive: true });
  const diskPath = path.resolve(INSPECTIONS_UPLOAD_DIR, fileName);

  // Guard against path traversal outside INSPECTIONS_UPLOAD_DIR
  if (!diskPath.startsWith(INSPECTIONS_UPLOAD_DIR + path.sep)) {
    throw new Error('Resolved upload path is outside the permitted directory.');
  }

  await fs.writeFile(diskPath, buffer);

  return {
    publicUrl: `/uploads/inspections/${fileName}`,
    createdDiskPath: diskPath,
    createdBlobUrl: null,
  };
}

export async function removeSavedFiles(diskPaths: Array<string | null | undefined>): Promise<void> {
  await Promise.all(
    diskPaths
      .filter((p): p is string => Boolean(p))
      .map(async (diskPath) => {
        try {
          await fs.unlink(diskPath);
        } catch {
          // Ignore missing files during rollback cleanup
        }
      })
  );
}

export async function cleanupPersistedImages(params: {
  diskPaths?: Array<string | null | undefined>;
  blobUrls?: Array<string | null | undefined>;
}): Promise<void> {
  const { diskPaths = [], blobUrls = [] } = params;
  await removeSavedFiles(diskPaths);

  const validBlobUrls = blobUrls.filter((u): u is string => Boolean(u));
  const blobToken = process.env.BLOB_READ_WRITE_TOKEN?.trim();
  if (validBlobUrls.length > 0 && blobToken) {
    try {
      await del(validBlobUrls, { token: blobToken });
    } catch {
      // Ignore blob cleanup errors so original failure is preserved
    }
  }
}
