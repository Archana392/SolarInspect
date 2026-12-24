import fs from 'fs';
import fsPromises from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import mysql from 'mysql2/promise';
import type { Pool, RowDataPacket } from 'mysql2/promise';
import { del, put } from '@vercel/blob';
import { ensureInspectionSchema } from '../server/db.ts';
import { INSPECTIONS_UPLOAD_DIR, isValidVercelBlobUrl } from '../server/imageStorage.ts';

/**
 * Safe, idempotent migration script: copies SolarInspect records from local MySQL
 * (inspections, inspection_defects, inspection_rule_checks) and local upload files
 * into TiDB Cloud Starter + Vercel Blob.
 *
 * Guarantees:
 * - Reads local MySQL strictly read-only (never modifies or deletes local records).
 * - Never drops or truncates tables on source or target.
 * - Safe to re-run (skips existing inspection IDs and avoids duplicate Blob uploads).
 * - Never prints passwords, tokens, or connection secrets.
 *
 * Usage:
 *   Dry-run (default, no target writes):
 *     npx tsx scripts/migrate-to-tidb.ts [--target-env=.env.vercel]
 *   Execute live migration (only after explicit approval):
 *     npx tsx scripts/migrate-to-tidb.ts --execute [--target-env=.env.vercel]
 */

interface RawInspectionRow extends RowDataPacket {
  id: string;
  cell_id: string;
  module_ref: string;
  inspected_at: Date | string;
  date_label: string;
  image_url: string;
  original_camera_url: string | null;
  image_name: string;
  analysis_source: string;
  is_sample_record: number | boolean;
  operator_note: string;
  primary_category: string;
  microcracks_count: number;
  inactive_regions_count: number;
  broken_cells_count: number;
  finger_interruptions_count: number;
  total_defects_count: number;
  grade: string;
  status: string;
  score: number;
  estimated_power_loss_percent: string | number;
  assessment_summary: string;
  assessment_recommendation: string;
  created_at: Date | string;
}

interface RawDefectRow extends RowDataPacket {
  id: string;
  inspection_id: string;
  sort_order: number;
  category: string;
  confidence: string | number;
  severity: string;
  area_percent: string | number;
  bbox_x: string | number;
  bbox_y: string | number;
  bbox_width: string | number;
  bbox_height: string | number;
  description: string;
}

interface RawRuleRow extends RowDataPacket {
  id: number;
  inspection_id: string;
  rule_id: string;
  label: string;
  threshold: string;
  observed: string;
  passed: number | boolean;
}

interface CountRow extends RowDataPacket {
  total: number;
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');

function isLoopbackHost(host: string): boolean {
  return host === '127.0.0.1' || host === 'localhost' || host === '::1';
}

function sanitizeError(err: unknown, secrets: Array<string | undefined>): string {
  let msg = err instanceof Error ? err.message : String(err);
  for (const s of secrets) {
    if (s && s.trim().length > 0) {
      msg = msg.split(s).join('***');
    }
  }
  return msg;
}

function parseArgs(): { execute: boolean; targetEnvFile: string | null } {
  let execute = false;
  let targetEnvFile: string | null = null;
  for (const arg of process.argv.slice(2)) {
    if (arg === '--execute') {
      execute = true;
    } else if (arg.startsWith('--target-env=')) {
      targetEnvFile = arg.slice('--target-env='.length).trim() || null;
    }
  }
  return { execute, targetEnvFile };
}

function loadEnvMap(filePath: string): Record<string, string> {
  if (!fs.existsSync(filePath)) return {};
  return dotenv.parse(fs.readFileSync(filePath));
}

function getContentType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case '.png':
      return 'image/png';
    case '.webp':
      return 'image/webp';
    default:
      return 'image/jpeg';
  }
}

function resolveLocalUploadPath(publicUrl: string): string | null {
  if (!publicUrl.startsWith('/uploads/inspections/')) return null;
  const relName = publicUrl.slice('/uploads/inspections/'.length);
  if (!relName || relName.includes('..') || relName.includes('/') || relName.includes('\\')) {
    throw new Error(`Unsafe local upload path detected: ${publicUrl}`);
  }
  const resolved = path.resolve(INSPECTIONS_UPLOAD_DIR, relName);
  if (!resolved.startsWith(INSPECTIONS_UPLOAD_DIR + path.sep)) {
    throw new Error(`Upload path escapes directory: ${publicUrl}`);
  }
  return resolved;
}

async function uploadLocalAssetToBlob(
  publicUrl: string,
  blobToken: string,
  createdBlobs: string[]
): Promise<string> {
  if (isValidVercelBlobUrl(publicUrl)) return publicUrl;
  if (publicUrl.startsWith('/src/assets/images/')) return publicUrl;

  const localPath = resolveLocalUploadPath(publicUrl);
  if (!localPath) {
    throw new Error(`Unsupported source imageUrl format for migration: ${publicUrl}`);
  }
  if (!fs.existsSync(localPath)) {
    throw new Error(`Missing local upload file required for migration: ${localPath}`);
  }

  const buffer = await fsPromises.readFile(localPath);
  const baseName = path.basename(localPath);
  const blob = await put(`inspections/${baseName}`, buffer, {
    access: 'public',
    contentType: getContentType(localPath),
    addRandomSuffix: true,
    token: blobToken,
  });
  createdBlobs.push(blob.url);
  return blob.url;
}

async function main() {
  const { execute, targetEnvFile } = parseArgs();

  const localEnv = loadEnvMap(path.resolve(PROJECT_ROOT, '.env'));
  const targetEnv = targetEnvFile
    ? loadEnvMap(path.resolve(PROJECT_ROOT, targetEnvFile))
    : {};

  const srcHost = (process.env.SOURCE_MYSQL_HOST || localEnv.MYSQL_HOST || '127.0.0.1').trim();
  const srcPort = Number(process.env.SOURCE_MYSQL_PORT || localEnv.MYSQL_PORT || 3306);
  const srcUser = (process.env.SOURCE_MYSQL_USER || localEnv.MYSQL_USER || 'root').trim();
  const srcPassword =
    process.env.SOURCE_MYSQL_PASSWORD ?? localEnv.MYSQL_PASSWORD ?? '';
  const srcDatabase = (
    process.env.SOURCE_MYSQL_DATABASE ||
    localEnv.MYSQL_DATABASE ||
    'solarinspect'
  ).trim();

  const tgtHost = (
    process.env.TARGET_TIDB_HOST ||
    targetEnv.TIDB_HOST ||
    process.env.TIDB_HOST ||
    ''
  ).trim();
  const tgtPort = Number(
    process.env.TARGET_TIDB_PORT ||
      targetEnv.TIDB_PORT ||
      process.env.TIDB_PORT ||
      4000
  );
  const tgtUser = (
    process.env.TARGET_TIDB_USER ||
    targetEnv.TIDB_USER ||
    process.env.TIDB_USER ||
    ''
  ).trim();
  const tgtPassword =
    process.env.TARGET_TIDB_PASSWORD ??
    targetEnv.TIDB_PASSWORD ??
    process.env.TIDB_PASSWORD ??
    '';
  const tgtDatabase = (
    process.env.TARGET_TIDB_DATABASE ||
    targetEnv.TIDB_DATABASE ||
    process.env.TIDB_DATABASE ||
    'solarinspect'
  ).trim();
  const blobToken = (
    process.env.BLOB_READ_WRITE_TOKEN ||
    targetEnv.BLOB_READ_WRITE_TOKEN ||
    ''
  ).trim();

  const secretValues = [srcPassword, tgtPassword, blobToken];

  if (!/^[A-Za-z0-9_-]+$/.test(tgtDatabase)) {
    throw new Error('Target database name must contain only alphanumeric characters, underscores, or hyphens.');
  }

  let sourcePool: Pool | null = null;
  let targetPool: Pool | null = null;

  try {
    sourcePool = mysql.createPool({
      host: srcHost,
      port: srcPort,
      user: srcUser,
      password: srcPassword,
      database: srcDatabase,
      connectionLimit: 2,
      timezone: 'Z',
      ...(isLoopbackHost(srcHost) ? { allowPublicKeyRetrieval: true } : {}),
    });

    const [srcInspections] = await sourcePool.query<RawInspectionRow[]>(
      'SELECT * FROM inspections ORDER BY inspected_at ASC'
    );
    const [srcDefects] = await sourcePool.query<RawDefectRow[]>(
      'SELECT * FROM inspection_defects ORDER BY inspection_id ASC, sort_order ASC'
    );
    const [srcRules] = await sourcePool.query<RawRuleRow[]>(
      'SELECT * FROM inspection_rule_checks ORDER BY inspection_id ASC, id ASC'
    );

    const defectsByInspection = new Map<string, RawDefectRow[]>();
    for (const d of srcDefects) {
      const list = defectsByInspection.get(d.inspection_id) || [];
      list.push(d);
      defectsByInspection.set(d.inspection_id, list);
    }

    const rulesByInspection = new Map<string, RawRuleRow[]>();
    for (const r of srcRules) {
      const list = rulesByInspection.get(r.inspection_id) || [];
      list.push(r);
      rulesByInspection.set(r.inspection_id, list);
    }

    const localUploadRefs = srcInspections.flatMap((row) =>
      [row.image_url, row.original_camera_url]
        .filter((u): u is string => Boolean(u && u.startsWith('/uploads/inspections/')))
        .map((u) => ({
          inspectionId: row.id,
          url: u,
          existsOnDisk: Boolean(resolveLocalUploadPath(u) && fs.existsSync(resolveLocalUploadPath(u)!)),
        }))
    );

    console.log(
      JSON.stringify(
        {
          mode: execute ? 'EXECUTE' : 'DRY_RUN',
          source: {
            host: srcHost,
            database: srcDatabase,
            inspections: srcInspections.length,
            defects: srcDefects.length,
            ruleChecks: srcRules.length,
            localUploadAssets: localUploadRefs,
          },
          targetConfigured: Boolean(tgtHost && tgtUser && tgtPassword),
          blobConfigured: Boolean(blobToken),
        },
        null,
        2
      )
    );

    if (!execute) {
      console.log('Dry-run complete. Re-run with --execute only after explicit user approval.');
      return;
    }

    if (!tgtHost || !tgtUser || !tgtPassword) {
      throw new Error(
        'Missing target TiDB credentials (TIDB_HOST, TIDB_USER, TIDB_PASSWORD).'
      );
    }
    if (isLoopbackHost(tgtHost)) {
      throw new Error('Safety check failed: target TiDB host must not be a loopback host.');
    }
    if (localUploadRefs.length > 0 && !blobToken) {
      throw new Error(
        'BLOB_READ_WRITE_TOKEN is required to migrate local /uploads/inspections/ images to Vercel Blob.'
      );
    }

    const tlsConfig = {
      minVersion: 'TLSv1.2' as const,
      rejectUnauthorized: process.env.MYSQL_SSL_REJECT_UNAUTHORIZED !== 'false',
    };

    if (process.env.MYSQL_SKIP_CREATE_DB !== 'true') {
      const bootstrapConn = await mysql.createConnection({
        host: tgtHost,
        port: tgtPort,
        user: tgtUser,
        password: tgtPassword,
        ssl: tlsConfig,
      });
      try {
        await bootstrapConn.query(
          `CREATE DATABASE IF NOT EXISTS \`${tgtDatabase}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
        );
      } catch (createErr) {
        const dbErr = createErr as { code?: string };
        if (
          dbErr?.code !== 'ER_DBACCESS_DENIED_ERROR' &&
          dbErr?.code !== 'ER_ACCESS_DENIED_ERROR' &&
          dbErr?.code !== 'ER_SPECIFIC_ACCESS_DENIED_ERROR'
        ) {
          throw createErr;
        }
      } finally {
        await bootstrapConn.end();
      }
    }

    targetPool = mysql.createPool({
      host: tgtHost,
      port: tgtPort,
      user: tgtUser,
      password: tgtPassword,
      database: tgtDatabase,
      connectionLimit: 3,
      timezone: 'Z',
      ssl: tlsConfig,
    });

    await ensureInspectionSchema(targetPool);

    let insertedCount = 0;
    let skippedCount = 0;
    const blobUpdates: Array<{ inspectionId: string; oldUrl: string; newUrl: string }> = [];

    for (const row of srcInspections) {
      const [existingRows] = await targetPool.query<RowDataPacket[]>(
        'SELECT id FROM inspections WHERE id = ? LIMIT 1',
        [row.id]
      );

      if (existingRows.length > 0) {
        skippedCount++;
        continue;
      }

      const createdBlobsForRow: string[] = [];
      const conn = await targetPool.getConnection();

      try {
        const targetImageUrl = row.image_url.startsWith('/uploads/inspections/')
          ? await uploadLocalAssetToBlob(row.image_url, blobToken, createdBlobsForRow)
          : row.image_url;

        if (targetImageUrl !== row.image_url) {
          blobUpdates.push({
            inspectionId: row.id,
            oldUrl: row.image_url,
            newUrl: targetImageUrl,
          });
        }

        let targetCameraUrl = row.original_camera_url;
        if (targetCameraUrl && targetCameraUrl.startsWith('/uploads/inspections/')) {
          targetCameraUrl = await uploadLocalAssetToBlob(
            targetCameraUrl,
            blobToken,
            createdBlobsForRow
          );
          blobUpdates.push({
            inspectionId: row.id,
            oldUrl: row.original_camera_url!,
            newUrl: targetCameraUrl,
          });
        }

        await conn.beginTransaction();

        await conn.query(
          `INSERT INTO inspections (
            id, cell_id, module_ref, inspected_at, date_label,
            image_url, original_camera_url, image_name, analysis_source, is_sample_record,
            operator_note, primary_category,
            microcracks_count, inactive_regions_count, broken_cells_count,
            finger_interruptions_count, total_defects_count,
            grade, status, score, estimated_power_loss_percent,
            assessment_summary, assessment_recommendation, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            row.id,
            row.cell_id,
            row.module_ref,
            row.inspected_at,
            row.date_label,
            targetImageUrl,
            targetCameraUrl,
            row.image_name,
            row.analysis_source,
            row.is_sample_record,
            row.operator_note,
            row.primary_category,
            row.microcracks_count,
            row.inactive_regions_count,
            row.broken_cells_count,
            row.finger_interruptions_count,
            row.total_defects_count,
            row.grade,
            row.status,
            row.score,
            row.estimated_power_loss_percent,
            row.assessment_summary,
            row.assessment_recommendation,
            row.created_at,
          ]
        );

        const rowDefects = defectsByInspection.get(row.id) || [];
        if (rowDefects.length > 0) {
          await conn.query(
            `INSERT INTO inspection_defects (
              id, inspection_id, sort_order, category, confidence, severity,
              area_percent, bbox_x, bbox_y, bbox_width, bbox_height, description
            ) VALUES ?`,
            [
              rowDefects.map((d) => [
                d.id,
                d.inspection_id,
                d.sort_order,
                d.category,
                d.confidence,
                d.severity,
                d.area_percent,
                d.bbox_x,
                d.bbox_y,
                d.bbox_width,
                d.bbox_height,
                d.description,
              ]),
            ]
          );
        }

        const rowRules = rulesByInspection.get(row.id) || [];
        if (rowRules.length > 0) {
          await conn.query(
            `INSERT INTO inspection_rule_checks (
              inspection_id, rule_id, label, threshold, observed, passed
            ) VALUES ?`,
            [
              rowRules.map((r) => [
                r.inspection_id,
                r.rule_id,
                r.label,
                r.threshold,
                r.observed,
                r.passed,
              ]),
            ]
          );
        }

        await conn.commit();
        insertedCount++;
      } catch (rowErr) {
        await conn.rollback().catch(() => {});
        if (createdBlobsForRow.length > 0 && blobToken) {
          await del(createdBlobsForRow, { token: blobToken }).catch(() => {});
        }
        throw new Error(
          `Failed migrating inspection ${row.id}: ${sanitizeError(rowErr, secretValues)}`
        );
      } finally {
        conn.release();
      }
    }

    const [[tgtInspectionCount]] = await targetPool.query<CountRow[]>(
      'SELECT COUNT(*) AS total FROM inspections'
    );
    const [[tgtDefectCount]] = await targetPool.query<CountRow[]>(
      'SELECT COUNT(*) AS total FROM inspection_defects'
    );
    const [[tgtRuleCount]] = await targetPool.query<CountRow[]>(
      'SELECT COUNT(*) AS total FROM inspection_rule_checks'
    );

    console.log(
      JSON.stringify(
        {
          migrationComplete: true,
          insertedCount,
          skippedCount,
          blobUpdates,
          verificationCounts: {
            source: {
              inspections: srcInspections.length,
              defects: srcDefects.length,
              ruleChecks: srcRules.length,
            },
            target: {
              inspections: Number(tgtInspectionCount?.total || 0),
              defects: Number(tgtDefectCount?.total || 0),
              ruleChecks: Number(tgtRuleCount?.total || 0),
            },
          },
        },
        null,
        2
      )
    );
  } finally {
    await Promise.all([
      sourcePool?.end().catch(() => {}),
      targetPool?.end().catch(() => {}),
    ]);
  }
}

main().catch((err) => {
  console.error(
    sanitizeError(err, [
      process.env.MYSQL_PASSWORD,
      process.env.SOURCE_MYSQL_PASSWORD,
      process.env.TIDB_PASSWORD,
      process.env.TARGET_TIDB_PASSWORD,
      process.env.BLOB_READ_WRITE_TOKEN,
    ])
  );
  process.exit(1);
});
