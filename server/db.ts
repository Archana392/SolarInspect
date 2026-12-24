import mysql from 'mysql2/promise';
import type { Pool, RowDataPacket } from 'mysql2/promise';
import type {
  AssessmentRuleCheck,
  DefectCategory,
  DetectedDefect,
  DetectedDefectCategory,
  DefectSeverity,
  InspectionRecord,
  ProgressionComparison,
  ProgressionStatus,
  QualityGrade,
  QualityStatus,
} from '../src/types/inspection.ts';

interface MySqlConfig {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
  connectionLimit: number;
  connectTimeout: number;
  skipCreateDatabase: boolean;
  isLocalLoopback: boolean;
  ssl?: {
    minVersion: 'TLSv1.2';
    rejectUnauthorized: boolean;
    ca?: string;
  };
}

interface InspectionRow extends RowDataPacket {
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
  primary_category: DefectCategory;
  microcracks_count: number;
  inactive_regions_count: number;
  broken_cells_count: number;
  finger_interruptions_count: number;
  total_defects_count: number;
  grade: QualityGrade;
  status: QualityStatus;
  score: number;
  estimated_power_loss_percent: string | number;
  assessment_summary: string;
  assessment_recommendation: string;
}

interface DefectRow extends RowDataPacket {
  id: string;
  inspection_id: string;
  sort_order: number;
  category: DetectedDefectCategory;
  confidence: string | number;
  severity: DefectSeverity;
  area_percent: string | number;
  bbox_x: string | number;
  bbox_y: string | number;
  bbox_width: string | number;
  bbox_height: string | number;
  description: string;
}

interface RuleCheckRow extends RowDataPacket {
  inspection_id: string;
  rule_id: string;
  label: string;
  threshold: string;
  observed: string;
  passed: number | boolean;
}

export interface InspectionListFilters {
  grade?: string;
  category?: string;
  cellId?: string;
  q?: string;
}

export interface DashboardStatsResponse {
  summary: {
    total: number;
    healthy: number;
    defective: number;
    avgScore: number;
    passRate: number;
    uniqueCells: number;
  };
  defectDistribution: Array<{
    category: string;
    count: number;
  }>;
  monthlyStats: Array<{
    month: string;
    healthy: number;
    defective: number;
    total: number;
  }>;
  recentInspections: InspectionRecord[];
}

export interface CellProgressionResponse {
  cellId: string;
  inspections: InspectionRecord[];
  latestComparison: ProgressionComparison | null;
}

const globalDbState = globalThis as typeof globalThis & {
  __solarInspectPool?: Pool | null;
  __solarInspectLastDbError?: string | null;
  __solarInspectInitPromise?: Promise<boolean> | null;
};

let pool: Pool | null = globalDbState.__solarInspectPool ?? null;
let lastDbError: string | null = globalDbState.__solarInspectLastDbError ?? null;

function isLoopbackHost(host: string): boolean {
  return host === '127.0.0.1' || host === 'localhost' || host === '::1';
}

function getMySqlConfig(): MySqlConfig {
  const mysqlHost = process.env.MYSQL_HOST?.trim();
  const tidbHost = process.env.TIDB_HOST?.trim();
  const usingTidb = !mysqlHost && Boolean(tidbHost);

  if (process.env.VERCEL && !mysqlHost && !tidbHost) {
    throw new Error(
      'Database host is not configured for Vercel deployment (set TIDB_HOST or MYSQL_HOST).'
    );
  }

  const host = mysqlHost || tidbHost || '127.0.0.1';
  const portRaw = process.env.MYSQL_PORT?.trim() || process.env.TIDB_PORT?.trim();
  const port = Number(portRaw || (usingTidb ? 4000 : 3306));
  const user =
    process.env.MYSQL_USER?.trim() || process.env.TIDB_USER?.trim() || 'root';

  const hasMysqlPassword =
    typeof process.env.MYSQL_PASSWORD === 'string' &&
    process.env.MYSQL_PASSWORD.length > 0;
  const password = usingTidb
    ? hasMysqlPassword
      ? (process.env.MYSQL_PASSWORD as string)
      : (process.env.TIDB_PASSWORD ?? '')
    : (process.env.MYSQL_PASSWORD ?? process.env.TIDB_PASSWORD ?? '');

  const database =
    process.env.MYSQL_DATABASE?.trim() ||
    process.env.TIDB_DATABASE?.trim() ||
    'solarinspect';
  const isLocalLoopback = isLoopbackHost(host);
  const isTiDbHost = usingTidb || host.endsWith('.tidbcloud.com');

  if (!/^[A-Za-z0-9_-]+$/.test(database)) {
    throw new Error(
      'Database name (MYSQL_DATABASE / TIDB_DATABASE) must contain only alphanumeric characters, underscores, or hyphens.'
    );
  }
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error('Database port (MYSQL_PORT / TIDB_PORT) must be a valid TCP port.');
  }

  const defaultLimit = process.env.VERCEL ? 3 : 5;
  const rawLimit = Number(process.env.MYSQL_CONNECTION_LIMIT || defaultLimit);
  const connectionLimit = Number.isFinite(rawLimit)
    ? Math.max(1, Math.min(25, Math.round(rawLimit)))
    : defaultLimit;

  const rawTimeout = Number(process.env.MYSQL_CONNECT_TIMEOUT_MS || 10000);
  const connectTimeout = Number.isFinite(rawTimeout)
    ? Math.max(2000, Math.min(30000, Math.round(rawTimeout)))
    : 10000;

  const sslEnv = (process.env.MYSQL_SSL || '').trim().toLowerCase();
  const useSsl = isTiDbHost || sslEnv === 'true' || (!isLocalLoopback && sslEnv !== 'false');
  const sslCa = process.env.MYSQL_SSL_CA?.trim()
    ? process.env.MYSQL_SSL_CA.replace(/\\n/g, '\n')
    : undefined;

  return {
    host,
    port,
    user,
    password,
    database,
    connectionLimit,
    connectTimeout,
    skipCreateDatabase: process.env.MYSQL_SKIP_CREATE_DB === 'true',
    isLocalLoopback,
    ssl: useSsl
      ? {
          minVersion: 'TLSv1.2',
          rejectUnauthorized: process.env.MYSQL_SSL_REJECT_UNAUTHORIZED !== 'false',
          ...(sslCa ? { ca: sslCa } : {}),
        }
      : undefined,
  };
}

export function isDatabaseConfigured(): boolean {
  const mysqlHost = process.env.MYSQL_HOST?.trim();
  const tidbHost = process.env.TIDB_HOST?.trim();
  const host = mysqlHost || tidbHost || (process.env.VERCEL ? '' : '127.0.0.1');
  const database =
    process.env.MYSQL_DATABASE?.trim() ||
    process.env.TIDB_DATABASE?.trim() ||
    'solarinspect';
  return Boolean(host && database);
}

function sanitizeDbError(err: unknown): string {
  let msg = err instanceof Error ? err.message : 'Database operation failed.';
  for (const secret of [process.env.MYSQL_PASSWORD, process.env.TIDB_PASSWORD]) {
    if (secret && secret.length > 0) {
      msg = msg.split(secret).join('***');
    }
  }
  return msg;
}

export async function ensureInspectionSchema(
  executor: Pick<Pool, 'query'>
): Promise<void> {
  await executor.query(`
    CREATE TABLE IF NOT EXISTS inspections (
      id VARCHAR(64) PRIMARY KEY,
      cell_id VARCHAR(64) NOT NULL,
      module_ref VARCHAR(64) NOT NULL,
      inspected_at DATETIME(3) NOT NULL,
      date_label VARCHAR(32) NOT NULL,
      image_url VARCHAR(512) NOT NULL,
      original_camera_url VARCHAR(512) NULL,
      image_name VARCHAR(255) NOT NULL,
      analysis_source VARCHAR(100) NOT NULL,
      is_sample_record BOOLEAN NOT NULL DEFAULT FALSE,
      operator_note TEXT NOT NULL,
      primary_category ENUM('Healthy', 'Microcrack', 'Inactive Region', 'Broken Cell', 'Finger Interruption') NOT NULL,
      microcracks_count INT NOT NULL DEFAULT 0,
      inactive_regions_count INT NOT NULL DEFAULT 0,
      broken_cells_count INT NOT NULL DEFAULT 0,
      finger_interruptions_count INT NOT NULL DEFAULT 0,
      total_defects_count INT NOT NULL DEFAULT 0,
      grade ENUM('Grade A', 'Grade B', 'Grade C') NOT NULL,
      status ENUM('Healthy', 'Minor Defect', 'Critical Defect') NOT NULL,
      score INT NOT NULL,
      estimated_power_loss_percent DECIMAL(5,1) NOT NULL,
      assessment_summary TEXT NOT NULL,
      assessment_recommendation TEXT NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_inspections_cell_time (cell_id, inspected_at),
      INDEX idx_inspections_time (inspected_at DESC),
      INDEX idx_inspections_grade (grade)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await executor.query(`
    CREATE TABLE IF NOT EXISTS inspection_defects (
      id VARCHAR(64) PRIMARY KEY,
      inspection_id VARCHAR(64) NOT NULL,
      sort_order INT NOT NULL DEFAULT 0,
      category ENUM('Microcrack', 'Inactive Region', 'Broken Cell', 'Finger Interruption') NOT NULL,
      confidence DECIMAL(4,2) NOT NULL,
      severity ENUM('Low', 'Moderate', 'Critical') NOT NULL,
      area_percent DECIMAL(5,1) NOT NULL,
      bbox_x DECIMAL(5,1) NOT NULL,
      bbox_y DECIMAL(5,1) NOT NULL,
      bbox_width DECIMAL(5,1) NOT NULL,
      bbox_height DECIMAL(5,1) NOT NULL,
      description TEXT NOT NULL,
      INDEX idx_defects_inspection (inspection_id),
      CONSTRAINT fk_defects_inspection
        FOREIGN KEY (inspection_id) REFERENCES inspections(id)
        ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await executor.query(`
    CREATE TABLE IF NOT EXISTS inspection_rule_checks (
      id BIGINT AUTO_INCREMENT PRIMARY KEY,
      inspection_id VARCHAR(64) NOT NULL,
      rule_id VARCHAR(64) NOT NULL,
      label VARCHAR(255) NOT NULL,
      threshold VARCHAR(128) NOT NULL,
      observed VARCHAR(128) NOT NULL,
      passed BOOLEAN NOT NULL,
      INDEX idx_rules_inspection (inspection_id),
      CONSTRAINT fk_rules_inspection
        FOREIGN KEY (inspection_id) REFERENCES inspections(id)
        ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
}

export async function initDatabase(): Promise<boolean> {
  if (pool) {
    return true;
  }
  if (globalDbState.__solarInspectInitPromise) {
    return globalDbState.__solarInspectInitPromise;
  }

  const runInit = async (): Promise<boolean> => {
    let nextPool: Pool | null = null;
    try {
      const cfg = getMySqlConfig();
      const allowLocalKeyRetrieval =
        process.env.NODE_ENV !== 'production' && cfg.isLocalLoopback && !cfg.ssl;

      if (!cfg.skipCreateDatabase) {
        const bootstrapConn = await mysql.createConnection({
          host: cfg.host,
          port: cfg.port,
          user: cfg.user,
          password: cfg.password,
          connectTimeout: cfg.connectTimeout,
          ...(cfg.ssl ? { ssl: cfg.ssl } : {}),
          ...(allowLocalKeyRetrieval ? { allowPublicKeyRetrieval: true } : {}),
        });

        try {
          await bootstrapConn.query(
            `CREATE DATABASE IF NOT EXISTS \`${cfg.database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
          );
        } catch (createErr) {
          const dbErr = createErr as { code?: string };
          // Least-privilege cloud DB accounts may lack CREATE DATABASE even when the schema exists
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

      nextPool = mysql.createPool({
        host: cfg.host,
        port: cfg.port,
        user: cfg.user,
        password: cfg.password,
        database: cfg.database,
        waitForConnections: true,
        connectionLimit: cfg.connectionLimit,
        maxIdle: Math.min(cfg.connectionLimit, process.env.VERCEL ? 2 : 3),
        idleTimeout: process.env.VERCEL ? 30000 : 60000,
        queueLimit: 0,
        connectTimeout: cfg.connectTimeout,
        enableKeepAlive: true,
        keepAliveInitialDelay: 10000,
        timezone: 'Z',
        ...(cfg.ssl ? { ssl: cfg.ssl } : {}),
        ...(allowLocalKeyRetrieval ? { allowPublicKeyRetrieval: true } : {}),
      });

      await ensureInspectionSchema(nextPool);

      pool = nextPool;
      lastDbError = null;
      globalDbState.__solarInspectPool = nextPool;
      globalDbState.__solarInspectLastDbError = null;
      return true;
    } catch (err) {
      if (nextPool) {
        await nextPool.end().catch(() => {});
      }
      lastDbError = sanitizeDbError(err);
      globalDbState.__solarInspectLastDbError = lastDbError;
      return false;
    } finally {
      globalDbState.__solarInspectInitPromise = null;
    }
  };

  globalDbState.__solarInspectInitPromise = runInit();
  return globalDbState.__solarInspectInitPromise;
}

export async function getDbPool(): Promise<Pool> {
  if (!pool) {
    const ok = await initDatabase();
    if (!ok || !pool) {
      const err = new Error(
        `MySQL database unavailable: ${lastDbError || 'connection failed'}`
      ) as Error & { statusCode?: number };
      err.statusCode = 503;
      throw err;
    }
  }
  return pool;
}

export async function checkDbHealth(): Promise<{
  connected: boolean;
  database: string;
  error?: string;
}> {
  let database =
    process.env.MYSQL_DATABASE?.trim() ||
    process.env.TIDB_DATABASE?.trim() ||
    'solarinspect';
  try {
    const cfg = getMySqlConfig();
    database = cfg.database;
    const activePool = await getDbPool();
    await activePool.query('SELECT 1');
    return { connected: true, database };
  } catch (err) {
    return {
      connected: false,
      database,
      error: sanitizeDbError(err),
    };
  }
}

export async function closeDbPool(): Promise<void> {
  if (pool) {
    await pool.end();
    pool = null;
    globalDbState.__solarInspectPool = null;
  }
}

function toMysqlDatetime(isoTimestamp: string): string {
  const parsed = new Date(isoTimestamp);
  const d = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
  return d.toISOString().slice(0, 23).replace('T', ' ');
}

function fromMysqlDatetime(value: Date | string): string {
  if (value instanceof Date) {
    return value.toISOString();
  }
  const normalized = value.includes('T') ? value : value.replace(' ', 'T') + 'Z';
  const parsed = new Date(normalized);
  return Number.isNaN(parsed.getTime()) ? new Date().toISOString() : parsed.toISOString();
}

async function hydrateInspections(
  activePool: Pool,
  rows: InspectionRow[]
): Promise<InspectionRecord[]> {
  if (rows.length === 0) return [];

  const ids = rows.map((r) => r.id);
  const placeholders = ids.map(() => '?').join(', ');

  const [defectRows] = await activePool.query<DefectRow[]>(
    `SELECT id, inspection_id, sort_order, category, confidence, severity, area_percent,
            bbox_x, bbox_y, bbox_width, bbox_height, description
     FROM inspection_defects
     WHERE inspection_id IN (${placeholders})
     ORDER BY sort_order ASC`,
    ids
  );

  const [ruleRows] = await activePool.query<RuleCheckRow[]>(
    `SELECT inspection_id, rule_id, label, threshold, observed, passed
     FROM inspection_rule_checks
     WHERE inspection_id IN (${placeholders})
     ORDER BY id ASC`,
    ids
  );

  const defectsByInspection = new Map<string, DetectedDefect[]>();
  for (const d of defectRows) {
    const list = defectsByInspection.get(d.inspection_id) || [];
    list.push({
      id: d.id,
      category: d.category,
      confidence: Number(d.confidence),
      severity: d.severity,
      areaPercent: Number(d.area_percent),
      bbox: {
        x: Number(d.bbox_x),
        y: Number(d.bbox_y),
        width: Number(d.bbox_width),
        height: Number(d.bbox_height),
      },
      description: d.description,
    });
    defectsByInspection.set(d.inspection_id, list);
  }

  const rulesByInspection = new Map<string, AssessmentRuleCheck[]>();
  for (const r of ruleRows) {
    const list = rulesByInspection.get(r.inspection_id) || [];
    list.push({
      id: r.rule_id,
      label: r.label,
      threshold: r.threshold,
      observed: r.observed,
      passed: Boolean(r.passed),
    });
    rulesByInspection.set(r.inspection_id, list);
  }

  return rows.map((row) => ({
    id: row.id,
    cellId: row.cell_id,
    moduleRef: row.module_ref,
    timestamp: fromMysqlDatetime(row.inspected_at),
    dateLabel: row.date_label,
    imageUrl: row.image_url,
    originalCameraUrl: row.original_camera_url || undefined,
    imageName: row.image_name,
    analysisSource: row.analysis_source as InspectionRecord['analysisSource'],
    isSampleRecord: Boolean(row.is_sample_record),
    operatorNote: row.operator_note,
    defects: defectsByInspection.get(row.id) || [],
    primaryCategory: row.primary_category,
    defectCounts: {
      microcracks: Number(row.microcracks_count),
      inactiveRegions: Number(row.inactive_regions_count),
      brokenCells: Number(row.broken_cells_count),
      fingerInterruptions: Number(row.finger_interruptions_count),
      total: Number(row.total_defects_count),
    },
    assessment: {
      grade: row.grade,
      status: row.status,
      score: Number(row.score),
      estimatedPowerLossPercent: Number(row.estimated_power_loss_percent),
      summary: row.assessment_summary,
      recommendation: row.assessment_recommendation,
      ruleChecks: rulesByInspection.get(row.id) || [],
    },
  }));
}

export async function insertInspection(record: InspectionRecord): Promise<InspectionRecord> {
  const activePool = await getDbPool();
  const conn = await activePool.getConnection();

  try {
    await conn.beginTransaction();

    await conn.query(
      `INSERT INTO inspections (
        id, cell_id, module_ref, inspected_at, date_label,
        image_url, original_camera_url, image_name, analysis_source, is_sample_record,
        operator_note, primary_category,
        microcracks_count, inactive_regions_count, broken_cells_count,
        finger_interruptions_count, total_defects_count,
        grade, status, score, estimated_power_loss_percent,
        assessment_summary, assessment_recommendation
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        record.id,
        record.cellId,
        record.moduleRef,
        toMysqlDatetime(record.timestamp),
        record.dateLabel,
        record.imageUrl,
        record.originalCameraUrl ?? null,
        record.imageName,
        record.analysisSource,
        record.isSampleRecord ? 1 : 0,
        record.operatorNote,
        record.primaryCategory,
        record.defectCounts.microcracks,
        record.defectCounts.inactiveRegions,
        record.defectCounts.brokenCells,
        record.defectCounts.fingerInterruptions,
        record.defectCounts.total,
        record.assessment.grade,
        record.assessment.status,
        record.assessment.score,
        record.assessment.estimatedPowerLossPercent,
        record.assessment.summary,
        record.assessment.recommendation,
      ]
    );

    if (record.defects.length > 0) {
      const defectValues = record.defects.map((defect, index) => [
        defect.id,
        record.id,
        index,
        defect.category,
        defect.confidence,
        defect.severity,
        defect.areaPercent,
        defect.bbox.x,
        defect.bbox.y,
        defect.bbox.width,
        defect.bbox.height,
        defect.description,
      ]);

      await conn.query(
        `INSERT INTO inspection_defects (
          id, inspection_id, sort_order, category, confidence, severity,
          area_percent, bbox_x, bbox_y, bbox_width, bbox_height, description
        ) VALUES ?`,
        [defectValues]
      );
    }

    if (record.assessment.ruleChecks.length > 0) {
      const ruleValues = record.assessment.ruleChecks.map((rule) => [
        record.id,
        rule.id,
        rule.label,
        rule.threshold,
        rule.observed,
        rule.passed ? 1 : 0,
      ]);

      await conn.query(
        `INSERT INTO inspection_rule_checks (
          inspection_id, rule_id, label, threshold, observed, passed
        ) VALUES ?`,
        [ruleValues]
      );
    }

    await conn.commit();
    return record;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

export async function listInspections(
  filters: InspectionListFilters = {}
): Promise<InspectionRecord[]> {
  const activePool = await getDbPool();
  const conditions: string[] = [];
  const params: Array<string> = [];

  if (filters.grade && filters.grade !== 'ALL') {
    conditions.push('grade = ?');
    params.push(filters.grade);
  }
  if (filters.category && filters.category !== 'ALL') {
    conditions.push('primary_category = ?');
    params.push(filters.category);
  }
  if (filters.cellId) {
    conditions.push('cell_id = ?');
    params.push(filters.cellId);
  }
  if (filters.q && filters.q.trim()) {
    const like = `%${filters.q.trim()}%`;
    conditions.push(
      '(id LIKE ? OR cell_id LIKE ? OR module_ref LIKE ? OR image_name LIKE ? OR primary_category LIKE ?)'
    );
    params.push(like, like, like, like, like);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const [rows] = await activePool.query<InspectionRow[]>(
    `SELECT * FROM inspections ${whereClause} ORDER BY inspected_at DESC`,
    params
  );

  return hydrateInspections(activePool, rows);
}

export async function getInspectionById(id: string): Promise<InspectionRecord | null> {
  const activePool = await getDbPool();
  const [rows] = await activePool.query<InspectionRow[]>(
    'SELECT * FROM inspections WHERE id = ? LIMIT 1',
    [id]
  );
  if (rows.length === 0) return null;
  const hydrated = await hydrateInspections(activePool, rows);
  return hydrated[0] || null;
}

export async function getDashboardStats(): Promise<DashboardStatsResponse> {
  const activePool = await getDbPool();

  interface SummaryRow extends RowDataPacket {
    total: number;
    healthy: number;
    defective: number;
    avg_score: string | number | null;
    unique_cells: number;
    microcracks_sum: string | number | null;
    inactive_sum: string | number | null;
    broken_sum: string | number | null;
    finger_sum: string | number | null;
  }

  interface MonthlyRow extends RowDataPacket {
    month: string;
    healthy: number;
    defective: number;
    total: number;
  }

  const [summaryRows] = await activePool.query<SummaryRow[]>(
    `SELECT
      COUNT(*) AS total,
      COALESCE(SUM(CASE WHEN total_defects_count = 0 THEN 1 ELSE 0 END), 0) AS healthy,
      COALESCE(SUM(CASE WHEN total_defects_count > 0 THEN 1 ELSE 0 END), 0) AS defective,
      ROUND(AVG(score)) AS avg_score,
      COUNT(DISTINCT cell_id) AS unique_cells,
      COALESCE(SUM(CASE WHEN total_defects_count > 0 THEN microcracks_count ELSE 0 END), 0) AS microcracks_sum,
      COALESCE(SUM(CASE WHEN total_defects_count > 0 THEN inactive_regions_count ELSE 0 END), 0) AS inactive_sum,
      COALESCE(SUM(CASE WHEN total_defects_count > 0 THEN broken_cells_count ELSE 0 END), 0) AS broken_sum,
      COALESCE(SUM(CASE WHEN total_defects_count > 0 THEN finger_interruptions_count ELSE 0 END), 0) AS finger_sum
     FROM inspections`
  );

  const [monthlyRows] = await activePool.query<MonthlyRow[]>(
    `SELECT
      LEFT(date_label, 7) AS month,
      COALESCE(SUM(CASE WHEN total_defects_count = 0 THEN 1 ELSE 0 END), 0) AS healthy,
      COALESCE(SUM(CASE WHEN total_defects_count > 0 THEN 1 ELSE 0 END), 0) AS defective,
      COUNT(*) AS total
     FROM inspections
     GROUP BY LEFT(date_label, 7)
     ORDER BY month ASC`
  );

  const [recentRows] = await activePool.query<InspectionRow[]>(
    `SELECT * FROM inspections
     ORDER BY inspected_at DESC
     LIMIT 6`
  );

  const s = summaryRows[0];
  const total = Number(s?.total || 0);
  const healthy = Number(s?.healthy || 0);
  const defective = Number(s?.defective || 0);
  const avgScore = total > 0 ? Number(s?.avg_score || 0) : 0;
  const passRate = total > 0 ? Math.round((healthy / total) * 100) : 0;

  return {
    summary: {
      total,
      healthy,
      defective,
      avgScore,
      passRate,
      uniqueCells: Number(s?.unique_cells || 0),
    },
    defectDistribution: [
      { category: 'Healthy Cells', count: healthy },
      { category: 'Microcracks', count: Number(s?.microcracks_sum || 0) },
      { category: 'Inactive Regions', count: Number(s?.inactive_sum || 0) },
      { category: 'Broken Cells', count: Number(s?.broken_sum || 0) },
      { category: 'Finger Breaks', count: Number(s?.finger_sum || 0) },
    ],
    monthlyStats: monthlyRows.map((m) => ({
      month: m.month,
      healthy: Number(m.healthy),
      defective: Number(m.defective),
      total: Number(m.total),
    })),
    recentInspections: await hydrateInspections(activePool, recentRows),
  };
}

function buildComparison(
  previous: InspectionRecord,
  current: InspectionRecord
): ProgressionComparison {
  const defectCountDelta = current.defectCounts.total - previous.defectCounts.total;
  const scoreDelta = current.assessment.score - previous.assessment.score;

  const prevInactive = previous.defects
    .filter((d) => d.category === 'Inactive Region' || d.category === 'Broken Cell')
    .reduce((sum, d) => sum + d.areaPercent, 0);
  const currInactive = current.defects
    .filter((d) => d.category === 'Inactive Region' || d.category === 'Broken Cell')
    .reduce((sum, d) => sum + d.areaPercent, 0);
  const inactiveAreaDelta = Number((currInactive - prevInactive).toFixed(1));

  let status: ProgressionStatus;
  let summary: string;

  if (defectCountDelta > 0 || scoreDelta <= -5 || inactiveAreaDelta >= 2) {
    status = 'Increased';
    summary = `Defect severity has increased between ${previous.dateLabel.slice(0, 10)} and ${current.dateLabel.slice(0, 10)}. Total defects changed by ${defectCountDelta >= 0 ? `+${defectCountDelta}` : defectCountDelta} and quality score shifted by ${scoreDelta} points.`;
  } else if (defectCountDelta < 0 || scoreDelta >= 5 || inactiveAreaDelta <= -2) {
    status = 'Decreased';
    summary = `Defect count or severity decreased between ${previous.dateLabel.slice(0, 10)} and ${current.dateLabel.slice(0, 10)} (score improved by +${scoreDelta} points), consistent with cell remediation or replacement.`;
  } else {
    status = 'Unchanged';
    summary = `Defect profile remained stable between ${previous.dateLabel.slice(0, 10)} and ${current.dateLabel.slice(0, 10)} with no measurable expansion in defect count or score degradation.`;
  }

  return {
    cellId: current.cellId,
    moduleRef: current.moduleRef,
    previous,
    current,
    status,
    defectCountDelta,
    scoreDelta,
    inactiveAreaDelta,
    summary,
  };
}

export async function getCellProgression(
  cellId: string
): Promise<CellProgressionResponse> {
  const activePool = await getDbPool();
  const [rows] = await activePool.query<InspectionRow[]>(
    `SELECT * FROM inspections
     WHERE cell_id = ?
     ORDER BY inspected_at ASC`,
    [cellId]
  );
  const inspections = await hydrateInspections(activePool, rows);
  const latestComparison =
    inspections.length >= 2
      ? buildComparison(inspections[inspections.length - 2], inspections[inspections.length - 1])
      : null;

  return {
    cellId,
    inspections,
    latestComparison,
  };
}
