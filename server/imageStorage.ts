import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');

export const UPLOADS_ROOT_DIR = path.resolve(PROJECT_ROOT, 'uploads');
export const INSPECTIONS_UPLOAD_DIR = path.resolve(UPLOADS_ROOT_DIR, 'inspections');
export const MAX_IMAGE_BYTES = 12 * 1024 * 1024;

const DATA_URL_REGEX = /^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=]+)$/;

export async function ensureUploadDirectories(): Promise<void> {
  await fs.mkdir(INSPECTIONS_UPLOAD_DIR, { recursive: true });
}

function sanitizeFilenameToken(raw: string): string {
  const cleaned = raw.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64);
  return cleaned || `ins_${Date.now()}`;
}

export function isPersistedOrBundledImagePath(value: string): boolean {
  if (!value || value.includes('..') || value.includes('\\')) {
    return false;
  }
  return (
    value.startsWith('/uploads/inspections/') ||
    value.startsWith('/src/assets/images/')
  );
}

/**
 * Validates an incoming image payload (either an already-persisted local URL path
 * or a base64 data URL) and writes new uploads to uploads/inspections/.
 * Returns the root-relative URL path to store in MySQL.
 */
export async function persistInspectionImage(
  imageInput: string,
  inspectionId: string,
  variant: 'el' | 'cam'
): Promise<{ publicUrl: string; createdDiskPath: string | null }> {
  const trimmed = imageInput.trim();
  if (isPersistedOrBundledImagePath(trimmed)) {
    return { publicUrl: trimmed, createdDiskPath: null };
  }

  const match = trimmed.match(DATA_URL_REGEX);
  if (!match) {
    const err = new Error(
      `Invalid ${variant} image payload. Expected a base64 JPG, PNG, or WEBP data URL or valid upload path.`
    ) as Error & { statusCode?: number };
    err.statusCode = 400;
    throw err;
  }

  const subtype = match[1] === 'jpeg' || match[1] === 'jpg' ? 'jpg' : match[1];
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

  await ensureUploadDirectories();

  const safeId = sanitizeFilenameToken(inspectionId);
  const fileName = `${safeId}-${variant}-${Date.now()}.${subtype}`;
  const diskPath = path.resolve(INSPECTIONS_UPLOAD_DIR, fileName);

  // Guard against path traversal outside INSPECTIONS_UPLOAD_DIR
  if (!diskPath.startsWith(INSPECTIONS_UPLOAD_DIR + path.sep)) {
    throw new Error('Resolved upload path is outside the permitted directory.');
  }

  await fs.writeFile(diskPath, buffer);

  return {
    publicUrl: `/uploads/inspections/${fileName}`,
    createdDiskPath: diskPath,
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
