import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  checkDbHealth,
  getCellProgression,
  getDashboardStats,
  getInspectionById,
  insertInspection,
  isDatabaseConfigured,
  listInspections,
} from './db.ts';
import {
  cleanupPersistedImages,
  isBlobStorageConfigured,
  MAX_IMAGE_BYTES,
  persistInspectionImage,
  UPLOADS_ROOT_DIR,
} from './imageStorage.ts';
import type {
  AssessmentRuleCheck,
  DefectCategory as FullDefectCategory,
  DetectedDefect,
  InspectionRecord,
  QualityGrade,
  QualityStatus,
} from '../src/types/inspection.ts';

type DefectCategory =
  | 'Microcrack'
  | 'Inactive Region'
  | 'Broken Cell'
  | 'Finger Interruption';

type DefectSeverity = 'Low' | 'Moderate' | 'Critical';

interface PixelRegionHint {
  kind: 'dark_zone' | 'crack_cluster';
  x: number;
  y: number;
  width: number;
  height: number;
  strength: number;
  areaPercent: number;
}

interface PixelTelemetryPayload {
  waferCoveragePercent?: number;
  luminanceSpread?: number;
  regions?: PixelRegionHint[];
}

interface RawModelDefect {
  category?: string;
  confidence?: number;
  severity?: string;
  areaPercent?: number;
  ymin?: number;
  xmin?: number;
  ymax?: number;
  xmax?: number;
  description?: string;
}

interface RawModelResponse {
  imageType?: string;
  uniformityAssessment?: string;
  hasAnyVisibleDamage?: boolean;
  analysisSummary?: string;
  defects?: RawModelDefect[];
}

const GEMINI_OVERALL_DEADLINE_MS = 42_000;
const GEMINI_ATTEMPT_TIMEOUT_MS = 22_000;
const GEMINI_MIN_ATTEMPT_MS = 3_500;

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      timeout: GEMINI_ATTEMPT_TIMEOUT_MS,
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function normalizeCategory(raw?: string): DefectCategory {
  const value = (raw || '').toLowerCase();
  if (value.includes('broken') || value.includes('fracture') || value.includes('shatter')) {
    return 'Broken Cell';
  }
  if (
    value.includes('inactive') ||
    value.includes('dead') ||
    value.includes('dark') ||
    value.includes('hotspot') ||
    value.includes('shadow')
  ) {
    return 'Inactive Region';
  }
  if (value.includes('finger') || value.includes('grid') || value.includes('busbar')) {
    return 'Finger Interruption';
  }
  return 'Microcrack';
}

function normalizeSeverity(
  raw: string | undefined,
  category: DefectCategory,
  areaPercent: number
): DefectSeverity {
  const value = (raw || '').toLowerCase();
  if (value === 'critical') return 'Critical';
  if (value === 'moderate') return 'Moderate';
  if (value === 'low') return 'Low';
  if (category === 'Broken Cell' || areaPercent >= 10) return 'Critical';
  if (category === 'Inactive Region' && areaPercent >= 5) return 'Critical';
  if (category === 'Finger Interruption' && areaPercent < 3) return 'Low';
  return 'Moderate';
}

function clamp(num: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, num));
}

function sanitizeDefects(rawDefects: RawModelDefect[] = []) {
  const now = Date.now();
  return rawDefects
    .map((item, idx) => {
      const ymin = clamp(Number(item.ymin ?? 0), 0, 980);
      const xmin = clamp(Number(item.xmin ?? 0), 0, 980);
      const ymax = clamp(Number(item.ymax ?? ymin + 80), ymin + 20, 1000);
      const xmax = clamp(Number(item.xmax ?? xmin + 80), xmin + 20, 1000);

      const x = Number((xmin / 10).toFixed(1));
      const y = Number((ymin / 10).toFixed(1));
      const width = Number(clamp((xmax - xmin) / 10, 3, 100 - x).toFixed(1));
      const height = Number(clamp((ymax - ymin) / 10, 3, 100 - y).toFixed(1));

      const category = normalizeCategory(item.category);
      const boxAreaRatio = (width * height) / 100;
      const areaPercent = Number(
        clamp(Number(item.areaPercent ?? boxAreaRatio * 0.45), 0.3, 95).toFixed(1)
      );
      const confidence = Number(clamp(Number(item.confidence ?? 0.85), 0.5, 0.99).toFixed(2));
      const severity = normalizeSeverity(item.severity, category, areaPercent);
      const description =
        (item.description || '').trim() ||
        `${category} detected in region [${x}%, ${y}%, ${width}%, ${height}%].`;

      return {
        id: `ai-${now}-${idx + 1}`,
        category,
        confidence,
        severity,
        areaPercent,
        bbox: { x, y, width, height },
        description,
      };
    })
    .slice(0, 15);
}

function sanitizeTelemetry(raw: unknown): PixelTelemetryPayload | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const regionsRaw = Array.isArray(obj.regions) ? obj.regions : [];
  const regions: PixelRegionHint[] = regionsRaw
    .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
    .slice(0, 12)
    .map((r) => ({
      kind: r.kind === 'dark_zone' ? 'dark_zone' : 'crack_cluster',
      x: clamp(Number(r.x ?? 0), 0, 95),
      y: clamp(Number(r.y ?? 0), 0, 95),
      width: clamp(Number(r.width ?? 10), 3, 100),
      height: clamp(Number(r.height ?? 10), 3, 100),
      strength: clamp(Number(r.strength ?? 0), 0, 1),
      areaPercent: clamp(Number(r.areaPercent ?? 1), 0.3, 95),
    }));

  return {
    waferCoveragePercent: clamp(Number(obj.waferCoveragePercent ?? 0), 0, 100),
    luminanceSpread: clamp(Number(obj.luminanceSpread ?? 0), 0, 1),
    regions,
  };
}

function telemetryToDefects(telemetry: PixelTelemetryPayload) {
  const now = Date.now();
  const strongRegions = (telemetry.regions || []).filter((r) => r.strength >= 0.42);
  return strongRegions.slice(0, 8).map((r, idx) => {
    const category: DefectCategory =
      r.kind === 'dark_zone' ? 'Inactive Region' : 'Microcrack';
    const severity: DefectSeverity =
      category === 'Inactive Region' && r.areaPercent >= 5 ? 'Critical' : 'Moderate';
    return {
      id: `cv-${now}-${idx + 1}`,
      category,
      confidence: Number(clamp(0.72 + r.strength * 0.2, 0.72, 0.92).toFixed(2)),
      severity,
      areaPercent: Number(r.areaPercent.toFixed(1)),
      bbox: {
        x: Number(r.x.toFixed(1)),
        y: Number(r.y.toFixed(1)),
        width: Number(clamp(r.width, 4, 100 - r.x).toFixed(1)),
        height: Number(clamp(r.height, 4, 100 - r.y).toFixed(1)),
      },
      description:
        r.kind === 'dark_zone'
          ? 'Localized low-luminescence dark inactive patch identified via spatial intensity contrast check.'
          : 'Non-grid dark crack pattern crossing active wafer region identified via diagonal gradient check.',
    };
  });
}

function createGeminiTimeoutError(message = 'Gemini request exceeded overall serverless time budget.'): Error & { statusCode: number } {
  const err = new Error(message) as Error & { statusCode: number };
  err.statusCode = 503;
  return err;
}

function isNonRetryableGeminiError(status: number | undefined, msgUpper: string): boolean {
  if (status === 400 || status === 401 || status === 403 || status === 404 || status === 422) {
    return true;
  }
  return (
    msgUpper.includes('API_KEY_INVALID') ||
    msgUpper.includes('PERMISSION_DENIED') ||
    msgUpper.includes('INVALID_ARGUMENT')
  );
}

function isTransientGeminiError(errObj: Error & { status?: number; statusCode?: number }, status: number | undefined, msgUpper: string): boolean {
  if (isNonRetryableGeminiError(status, msgUpper)) {
    return false;
  }
  return (
    status === 429 ||
    status === 503 ||
    status === 502 ||
    status === 504 ||
    errObj.name === 'AbortError' ||
    errObj.name === 'TimeoutError' ||
    msgUpper.includes('RESOURCE_EXHAUSTED') ||
    msgUpper.includes('UNAVAILABLE') ||
    msgUpper.includes('DEADLINE') ||
    msgUpper.includes('TIMEOUT') ||
    msgUpper.includes('ABORT') ||
    msgUpper.includes('FETCH FAILED') ||
    msgUpper.includes('429') ||
    msgUpper.includes('503')
  );
}

async function callGeminiWithRetry<T>(
  fn: (abortSignal: AbortSignal) => Promise<T>,
  deadlineAt: number,
  maxAttempts = 3
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const remainingMs = deadlineAt - Date.now();
    if (remainingMs < GEMINI_MIN_ATTEMPT_MS) {
      throw lastError ?? createGeminiTimeoutError();
    }

    const attemptBudgetMs = Math.min(GEMINI_ATTEMPT_TIMEOUT_MS, remainingMs);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), attemptBudgetMs);

    try {
      return await fn(controller.signal);
    } catch (err) {
      lastError = err;
      const errObj = err as Error & { status?: number; statusCode?: number };
      const status = errObj.statusCode || errObj.status;
      const msgUpper = (errObj.message || '').toUpperCase();

      if (!isTransientGeminiError(errObj, status, msgUpper) || attempt === maxAttempts) {
        throw err;
      }

      const backoffMs = Math.min(1500, 500 * attempt);
      if (Date.now() + backoffMs + GEMINI_MIN_ATTEMPT_MS >= deadlineAt) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, backoffMs));
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError;
}

const DEFECT_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    imageType: {
      type: Type.STRING,
      description: 'Short label of image type, e.g. EL Wafer Scan or Optical Solar Cell Photo.',
    },
    uniformityAssessment: {
      type: Type.STRING,
      description:
        'Must be one of: Uniform, Uneven Shading / Dark Zones, Visible Cracks, Severe Fracture.',
    },
    hasAnyVisibleDamage: {
      type: Type.BOOLEAN,
      description:
        'True if ANY crack, dark blotch/inactive shadow, fracture, or finger interruption is visible anywhere on the solar cell.',
    },
    analysisSummary: {
      type: Type.STRING,
      description: 'Concise 1-sentence technical observation of cell condition.',
    },
    defects: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          category: {
            type: Type.STRING,
            description:
              'Must be one of: Microcrack, Inactive Region, Broken Cell, Finger Interruption.',
          },
          confidence: {
            type: Type.NUMBER,
            description: 'Detection confidence between 0.50 and 0.99.',
          },
          severity: {
            type: Type.STRING,
            description: 'Must be one of: Low, Moderate, Critical.',
          },
          areaPercent: {
            type: Type.NUMBER,
            description: 'Estimated percentage of total cell surface affected (0.3 to 95).',
          },
          ymin: {
            type: Type.INTEGER,
            description: 'Top edge in 0-1000 normalized coordinates.',
          },
          xmin: {
            type: Type.INTEGER,
            description: 'Left edge in 0-1000 normalized coordinates.',
          },
          ymax: {
            type: Type.INTEGER,
            description: 'Bottom edge in 0-1000 normalized coordinates.',
          },
          xmax: {
            type: Type.INTEGER,
            description: 'Right edge in 0-1000 normalized coordinates.',
          },
          description: {
            type: Type.STRING,
            description: 'Clear 1-sentence description of the defect location and morphology.',
          },
        },
        required: [
          'category',
          'confidence',
          'severity',
          'areaPercent',
          'ymin',
          'xmin',
          'ymax',
          'xmax',
          'description',
        ],
      },
    },
  },
  required: [
    'imageType',
    'uniformityAssessment',
    'hasAnyVisibleDamage',
    'analysisSummary',
    'defects',
  ],
};

async function runGeminiPass(
  ai: GoogleGenAI,
  base64Data: string,
  mimeType: string,
  prompt: string,
  thinkingLevel: ThinkingLevel,
  deadlineAt: number
): Promise<RawModelResponse> {
  const systemInstruction = `You are a high-precision photovoltaic (PV) electroluminescence (EL) and solar-cell defect inspection engine.
Your top priority is NEVER missing real solar-cell damage (zero false negatives on damaged cells).

In an EL solar cell image:
- A HEALTHY cell has smooth, uniform gray/blue electroluminescence across the entire wafer, crossed ONLY by clean, straight parallel white/dark horizontal busbars and fine evenly spaced vertical grid fingers.
- ANY jagged, diagonal, curved, branching, or spiderweb dark lines are cracks ("Microcrack" or "Broken Cell").
- ANY blotchy dark clouds, uneven dark patches, dark triangles, or unlit black segments inside the wafer are "Inactive Region" (or "Broken Cell" if severed by a major fracture).
- Broken/missing fine horizontal or vertical grid streaks are "Finger Interruption".

Classification guide:
1. "Broken Cell": major fractures splitting or shattering the cell, missing wafer corners/pieces.
2. "Inactive Region": dark/black dead zones, cloudy dark patches, disconnected regions, burn/hotspot spots.
3. "Microcrack": hairline, diagonal, dendritic, or spiderweb dark crack lines anywhere on the wafer.
4. "Finger Interruption": localized broken or unlit grid finger segments.

Critical rules:
- Inspect all 4 quadrants and the center carefully.
- NEVER dismiss dark patches or branching diagonal lines as lighting artifacts — in EL scans, dark patches and dark diagonal lines indicate real electrical/structural damage.
- Set hasAnyVisibleDamage = true and populate defects with bounding boxes (ymin, xmin, ymax, xmax on 0-1000 scale) whenever ANY damage is present.
- ONLY return hasAnyVisibleDamage = false and defects = [] when the entire silicon wafer surface is genuinely smooth and uniform.`;

  const response = await callGeminiWithRetry(
    (abortSignal) =>
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: {
          parts: [
            {
              inlineData: {
                mimeType,
                data: base64Data,
              },
            },
            { text: prompt },
          ],
        },
        config: {
          abortSignal,
          systemInstruction,
          thinkingConfig: { thinkingLevel },
          responseMimeType: 'application/json',
          responseSchema: DEFECT_RESPONSE_SCHEMA,
          seed: 42,
        },
      }),
    deadlineAt
  );

  const rawText = (response.text || '').trim();
  if (!rawText) {
    throw new Error('Model returned an empty analysis response.');
  }
  return JSON.parse(rawText) as RawModelResponse;
}

async function analyzeSolarImageWithGemini(
  base64Data: string,
  mimeType: string,
  operatorNote: string,
  telemetry: PixelTelemetryPayload | null,
  captureSource: 'camera_rgb_to_el' | 'el_upload'
) {
  const ai = getGeminiClient();
  if (!ai) {
    const err = new Error(
      'GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY in project environment variables to inspect uploaded images.'
    ) as Error & { statusCode?: number };
    err.statusCode = 503;
    throw err;
  }

  const telemetryHintsText =
    telemetry && telemetry.regions && telemetry.regions.length > 0
      ? ` Spatial luminance pre-scan flagged ${telemetry.regions.length} localized non-uniform regions (coordinates in 0-100%): ${telemetry.regions
          .map(
            (r) =>
              `${r.kind} at [x=${r.x}%, y=${r.y}%, w=${r.width}%, h=${r.height}%]`
          )
          .join('; ')}. Verify whether each corresponds to cracks, inactive regions, or fractures.`
      : '';

  const cameraContext =
    captureSource === 'camera_rgb_to_el'
      ? 'This image is a live camera photograph of a solar panel/cell (converted to an EL view on the frontend). Inspect the visible solar cells and panel surface for physical cracks, shattered glass, broken cells, burn/hotspot marks, dark dead cells, shading/delamination, or missing grid fingers. '
      : '';

  const basePrompt =
    cameraContext +
    (operatorNote
      ? `Inspect this solar cell / panel image thoroughly for ALL cracks, dark inactive patches, broken sections, or finger interruptions. Operator note: ${operatorNote}.`
      : 'Inspect this solar cell / panel image thoroughly for ALL cracks, dark inactive patches, broken sections, or finger interruptions.') +
    telemetryHintsText;

  const deadlineAt = Date.now() + GEMINI_OVERALL_DEADLINE_MS;

  const pass1 = await runGeminiPass(
    ai,
    base64Data,
    mimeType,
    basePrompt,
    ThinkingLevel.LOW,
    deadlineAt
  );
  let defects = sanitizeDefects(pass1.defects || []);
  let finalSummary = pass1.analysisSummary || '';
  const imageType = pass1.imageType || 'Solar Cell Image';

  const hasStrongTelemetry =
    Boolean(telemetry?.regions?.some((r) => r.strength >= 0.42)) ||
    Boolean((telemetry?.luminanceSpread || 0) >= 0.34);

  const modelFlaggedNonUniform =
    Boolean(pass1.hasAnyVisibleDamage) ||
    (pass1.uniformityAssessment &&
      !pass1.uniformityAssessment.toLowerCase().includes('uniform'));

  if (
    defects.length === 0 &&
    (modelFlaggedNonUniform || hasStrongTelemetry) &&
    deadlineAt - Date.now() >= 10_000
  ) {
    const retryPrompt = `HIGH-SENSITIVITY RE-INSPECTION REQUIRED:
The initial pass returned 0 bounding boxes, even though visual uniformity (${pass1.uniformityAssessment || 'flagged'}) or spatial intensity analysis indicated localized anomalies${telemetryHintsText ? ':' + telemetryHintsText : '.'}
Re-examine EVERY quadrant of the solar cell closely. Look for:
- Diagonal, jagged, or branching dark cracks (Microcrack / Broken Cell)
- Blotchy dark shadows or unlit dead patches (Inactive Region)
- Discontinuous grid lines (Finger Interruption)
If ANY damage exists, you MUST return bounding boxes for every affected region.`;

    const pass2 = await runGeminiPass(
      ai,
      base64Data,
      mimeType,
      retryPrompt,
      ThinkingLevel.MEDIUM,
      deadlineAt
    );
    defects = sanitizeDefects(pass2.defects || []);
    if (pass2.analysisSummary) {
      finalSummary = pass2.analysisSummary;
    }
  }

  if (defects.length === 0 && telemetry && hasStrongTelemetry) {
    const cvDefects = telemetryToDefects(telemetry);
    if (cvDefects.length > 0) {
      defects = cvDefects;
      finalSummary =
        finalSummary ||
        'Localized dark inactive areas and/or non-grid crack anomalies detected by spatial EL intensity verification.';
    }
  }

  return {
    imageType,
    analysisSummary: finalSummary,
    defects,
  };
}

const VALID_DEFECT_CATEGORIES = new Set<DefectCategory>([
  'Microcrack',
  'Inactive Region',
  'Broken Cell',
  'Finger Interruption',
]);

const VALID_PRIMARY_CATEGORIES = new Set<FullDefectCategory>([
  'Healthy',
  'Microcrack',
  'Inactive Region',
  'Broken Cell',
  'Finger Interruption',
]);

const VALID_SEVERITIES = new Set<DefectSeverity>(['Low', 'Moderate', 'Critical']);
const VALID_GRADES = new Set<QualityGrade>(['Grade A', 'Grade B', 'Grade C']);
const VALID_STATUSES = new Set<QualityStatus>([
  'Healthy',
  'Minor Defect',
  'Critical Defect',
]);

function sanitizeServerMessage(raw: string): string {
  let msg = raw;
  for (const secret of [
    process.env.GEMINI_API_KEY,
    process.env.MYSQL_PASSWORD,
    process.env.TIDB_PASSWORD,
    process.env.BLOB_READ_WRITE_TOKEN,
  ]) {
    if (secret && secret.trim().length > 0) {
      msg = msg.split(secret).join('***');
    }
  }
  return msg;
}

function createValidationError(message: string, statusCode = 400): Error & { statusCode: number } {
  const err = new Error(message) as Error & { statusCode: number };
  err.statusCode = statusCode;
  return err;
}

function validateInspectionPayload(body: unknown): InspectionRecord {
  if (!body || typeof body !== 'object') {
    throw createValidationError('Request body must be a JSON object.');
  }

  const raw = body as Record<string, unknown>;
  const isSampleRecord = Boolean(raw.isSampleRecord);

  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  const cellId = typeof raw.cellId === 'string' ? raw.cellId.trim().toUpperCase() : '';
  const moduleRef =
    typeof raw.moduleRef === 'string' ? raw.moduleRef.trim().toUpperCase() : '';
  const timestampRaw = typeof raw.timestamp === 'string' ? raw.timestamp.trim() : '';
  const dateLabel = typeof raw.dateLabel === 'string' ? raw.dateLabel.trim() : '';
  const imageUrl = typeof raw.imageUrl === 'string' ? raw.imageUrl.trim() : '';
  const originalCameraUrl =
    typeof raw.originalCameraUrl === 'string' && raw.originalCameraUrl.trim()
      ? raw.originalCameraUrl.trim()
      : undefined;
  const imageName = typeof raw.imageName === 'string' ? raw.imageName.trim() : '';
  const analysisSource =
    typeof raw.analysisSource === 'string' ? raw.analysisSource.trim() : '';
  const operatorNote =
    typeof raw.operatorNote === 'string' ? raw.operatorNote.trim().slice(0, 2000) : '';

  if (!id || !/^[A-Za-z0-9_-]{3,64}$/.test(id)) {
    throw createValidationError('Invalid or missing inspection id.');
  }
  if (!cellId || cellId.length > 64) {
    throw createValidationError('Invalid or missing cellId.');
  }
  if (!moduleRef || moduleRef.length > 64) {
    throw createValidationError('Invalid or missing moduleRef.');
  }
  const parsedTime = new Date(timestampRaw);
  if (!timestampRaw || Number.isNaN(parsedTime.getTime())) {
    throw createValidationError('Invalid or missing timestamp.');
  }
  if (!dateLabel || dateLabel.length > 32) {
    throw createValidationError('Invalid or missing dateLabel.');
  }
  if (!imageUrl) {
    throw createValidationError('Missing imageUrl.');
  }
  if (!imageName || imageName.length > 255) {
    throw createValidationError('Invalid or missing imageName.');
  }
  if (!analysisSource || analysisSource.length > 100) {
    throw createValidationError('Invalid or missing analysisSource.');
  }

  if (!Array.isArray(raw.defects)) {
    throw createValidationError('defects must be an array.');
  }

  const defects: DetectedDefect[] = raw.defects.slice(0, 50).map((item, idx) => {
    if (!item || typeof item !== 'object') {
      throw createValidationError(`Invalid defect entry at index ${idx}.`);
    }
    const d = item as Record<string, unknown>;
    const category = d.category as DefectCategory;
    if (!VALID_DEFECT_CATEGORIES.has(category)) {
      throw createValidationError(`Invalid defect category at index ${idx}.`);
    }
    const severity = d.severity as DefectSeverity;
    if (!VALID_SEVERITIES.has(severity)) {
      throw createValidationError(`Invalid defect severity at index ${idx}.`);
    }
    const bboxRaw = d.bbox as Record<string, unknown> | undefined;
    if (!bboxRaw || typeof bboxRaw !== 'object') {
      throw createValidationError(`Missing bbox at defect index ${idx}.`);
    }

    const defectId =
      typeof d.id === 'string' && d.id.trim()
        ? d.id.trim().slice(0, 64)
        : `${id}-def-${idx + 1}`;

    return {
      id: defectId,
      category,
      confidence: Number(clamp(Number(d.confidence ?? 0.85), 0, 1).toFixed(2)),
      severity,
      areaPercent: Number(clamp(Number(d.areaPercent ?? 0.5), 0, 100).toFixed(1)),
      bbox: {
        x: Number(clamp(Number(bboxRaw.x ?? 0), 0, 100).toFixed(1)),
        y: Number(clamp(Number(bboxRaw.y ?? 0), 0, 100).toFixed(1)),
        width: Number(clamp(Number(bboxRaw.width ?? 1), 0, 100).toFixed(1)),
        height: Number(clamp(Number(bboxRaw.height ?? 1), 0, 100).toFixed(1)),
      },
      description:
        typeof d.description === 'string' && d.description.trim()
          ? d.description.trim().slice(0, 1000)
          : `${category} defect detected.`,
    };
  });

  const primaryCategory = raw.primaryCategory as FullDefectCategory;
  if (!VALID_PRIMARY_CATEGORIES.has(primaryCategory)) {
    throw createValidationError('Invalid primaryCategory.');
  }

  const countsRaw = raw.defectCounts as Record<string, unknown> | undefined;
  if (!countsRaw || typeof countsRaw !== 'object') {
    throw createValidationError('Missing defectCounts.');
  }

  const assessmentRaw = raw.assessment as Record<string, unknown> | undefined;
  if (!assessmentRaw || typeof assessmentRaw !== 'object') {
    throw createValidationError('Missing assessment.');
  }
  const grade = assessmentRaw.grade as QualityGrade;
  const status = assessmentRaw.status as QualityStatus;
  if (!VALID_GRADES.has(grade) || !VALID_STATUSES.has(status)) {
    throw createValidationError('Invalid assessment grade or status.');
  }

  const ruleChecksRaw = Array.isArray(assessmentRaw.ruleChecks)
    ? assessmentRaw.ruleChecks
    : [];
  const ruleChecks: AssessmentRuleCheck[] = ruleChecksRaw.slice(0, 20).map((r, idx) => {
    if (!r || typeof r !== 'object') {
      throw createValidationError(`Invalid ruleCheck at index ${idx}.`);
    }
    const rc = r as Record<string, unknown>;
    return {
      id: typeof rc.id === 'string' ? rc.id.slice(0, 64) : `rule-${idx + 1}`,
      label: typeof rc.label === 'string' ? rc.label.slice(0, 255) : 'Rule Check',
      threshold: typeof rc.threshold === 'string' ? rc.threshold.slice(0, 128) : '',
      observed: typeof rc.observed === 'string' ? rc.observed.slice(0, 128) : '',
      passed: Boolean(rc.passed),
    };
  });

  return {
    id,
    cellId,
    moduleRef,
    timestamp: parsedTime.toISOString(),
    dateLabel,
    imageUrl,
    originalCameraUrl,
    imageName,
    analysisSource: analysisSource as InspectionRecord['analysisSource'],
    isSampleRecord,
    operatorNote: operatorNote || 'Interactive EL inspection session.',
    defects,
    primaryCategory,
    defectCounts: {
      microcracks: Math.max(0, Math.round(Number(countsRaw.microcracks ?? 0))),
      inactiveRegions: Math.max(0, Math.round(Number(countsRaw.inactiveRegions ?? 0))),
      brokenCells: Math.max(0, Math.round(Number(countsRaw.brokenCells ?? 0))),
      fingerInterruptions: Math.max(
        0,
        Math.round(Number(countsRaw.fingerInterruptions ?? 0))
      ),
      total: Math.max(0, Math.round(Number(countsRaw.total ?? defects.length))),
    },
    assessment: {
      grade,
      status,
      score: Math.round(clamp(Number(assessmentRaw.score ?? 0), 0, 100)),
      estimatedPowerLossPercent: Number(
        clamp(Number(assessmentRaw.estimatedPowerLossPercent ?? 0), 0, 100).toFixed(1)
      ),
      summary:
        typeof assessmentRaw.summary === 'string'
          ? assessmentRaw.summary.slice(0, 2000)
          : '',
      recommendation:
        typeof assessmentRaw.recommendation === 'string'
          ? assessmentRaw.recommendation.slice(0, 2000)
          : '',
      ruleChecks,
    },
  };
}

export function registerApiRoutes(app: express.Express): void {
  if (!process.env.VERCEL) {
    app.use('/uploads', express.static(UPLOADS_ROOT_DIR));
  }

  app.get('/api/health', async (_req: Request, res: Response) => {
    const dbHealth = await checkDbHealth();
    res.json({
      status: 'ok',
      runtime: process.env.VERCEL ? 'vercel-serverless' : 'node-server',
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
      blobConfigured: isBlobStorageConfigured(),
      dbConfigured: isDatabaseConfigured(),
      dbConnected: dbHealth.connected,
      database: dbHealth.database,
      ...(dbHealth.error ? { dbError: dbHealth.error } : {}),
    });
  });

  app.post('/api/inspections/analyze', async (req: Request, res: Response) => {
    try {
      const { imageDataUrl, operatorNote, pixelTelemetry, captureSource } = req.body as {
        imageDataUrl?: string;
        operatorNote?: string;
        pixelTelemetry?: unknown;
        captureSource?: string;
      };

      if (!imageDataUrl || typeof imageDataUrl !== 'string') {
        res.status(400).json({ error: 'Missing imageDataUrl in request body.' });
        return;
      }

      const match = imageDataUrl.match(
        /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/
      );
      if (!match) {
        res.status(400).json({
          error: 'Invalid image payload. Expected a base64 JPG, PNG, or WEBP data URL.',
        });
        return;
      }

      const mimeType = match[1] === 'image/jpg' ? 'image/jpeg' : match[1];
      const base64Data = match[2];
      const approxBytes = Math.floor((base64Data.length * 3) / 4);
      if (approxBytes > MAX_IMAGE_BYTES) {
        res.status(413).json({
          error: 'Image size exceeds the 12 MB limit. Please upload a smaller image.',
        });
        return;
      }

      const safeNote =
        typeof operatorNote === 'string' ? operatorNote.slice(0, 500) : '';
      const safeTelemetry = sanitizeTelemetry(pixelTelemetry);
      const safeCaptureSource =
        captureSource === 'camera_rgb_to_el' ? 'camera_rgb_to_el' : 'el_upload';

      const result = await analyzeSolarImageWithGemini(
        base64Data,
        mimeType,
        safeNote,
        safeTelemetry,
        safeCaptureSource
      );
      res.json(result);
    } catch (err) {
      const errorObj = err as Error & { status?: number; statusCode?: number };
      const status = errorObj.statusCode || errorObj.status || 500;
      let message = errorObj.message || 'Image inspection failed on the server.';
      try {
        const parsedErr = JSON.parse(message) as { error?: { message?: string } };
        if (parsedErr?.error?.message) {
          message = parsedErr.error.message;
        }
      } catch {
        // Keep original message if not JSON
      }

      const msgUpper = message.toUpperCase();
      if (
        status === 403 ||
        msgUpper.includes('API_KEY_INVALID') ||
        msgUpper.includes('PERMISSION_DENIED')
      ) {
        res.status(403).json({
          error:
            'Gemini API key is invalid or unauthorized. Please verify GEMINI_API_KEY in project environment variables.',
        });
        return;
      }
      if (status === 429 || msgUpper.includes('RESOURCE_EXHAUSTED')) {
        res.status(429).json({
          error:
            'Gemini API rate limit reached (HTTP 429). Please wait a moment or check quota in project environment variables; no inspection record was saved.',
        });
        return;
      }
      if (
        status === 503 ||
        status === 502 ||
        status === 504 ||
        errorObj.name === 'AbortError' ||
        errorObj.name === 'TimeoutError' ||
        msgUpper.includes('UNAVAILABLE') ||
        msgUpper.includes('HIGH DEMAND') ||
        msgUpper.includes('TIMEOUT') ||
        msgUpper.includes('DEADLINE') ||
        msgUpper.includes('ABORT')
      ) {
        res.status(503).json({
          error: message.includes('GEMINI_API_KEY')
            ? message
            : 'Gemini Vision service is temporarily unavailable or timed out (HTTP 503). Please retry in a few moments; no inspection record was saved.',
        });
        return;
      }

      res
        .status(status >= 400 && status < 600 ? status : 500)
        .json({ error: sanitizeServerMessage(message) });
    }
  });

  app.get('/api/inspections', async (req: Request, res: Response) => {
    try {
      const grade = typeof req.query.grade === 'string' ? req.query.grade : undefined;
      const category =
        typeof req.query.category === 'string' ? req.query.category : undefined;
      const cellId = typeof req.query.cellId === 'string' ? req.query.cellId : undefined;
      const q = typeof req.query.q === 'string' ? req.query.q : undefined;

      const inspections = await listInspections({ grade, category, cellId, q });
      res.json({ inspections });
    } catch (err) {
      const errorObj = err as Error & { statusCode?: number };
      const status = errorObj.statusCode || 500;
      res
        .status(status >= 400 && status < 600 ? status : 500)
        .json({ error: sanitizeServerMessage(errorObj.message || 'Failed to load inspections.') });
    }
  });

  app.post('/api/inspections', async (req: Request, res: Response) => {
    const createdDiskPaths: string[] = [];
    const createdBlobUrls: string[] = [];
    try {
      const validated = validateInspectionPayload(req.body);

      const savedEl = await persistInspectionImage(validated.imageUrl, validated.id, 'el');
      if (savedEl.createdDiskPath) createdDiskPaths.push(savedEl.createdDiskPath);
      if (savedEl.createdBlobUrl) createdBlobUrls.push(savedEl.createdBlobUrl);

      let savedCamUrl: string | undefined;
      if (validated.originalCameraUrl) {
        const savedCam = await persistInspectionImage(
          validated.originalCameraUrl,
          validated.id,
          'cam'
        );
        if (savedCam.createdDiskPath) createdDiskPaths.push(savedCam.createdDiskPath);
        if (savedCam.createdBlobUrl) createdBlobUrls.push(savedCam.createdBlobUrl);
        savedCamUrl = savedCam.publicUrl;
      }

      const recordToSave: InspectionRecord = {
        ...validated,
        imageUrl: savedEl.publicUrl,
        originalCameraUrl: savedCamUrl,
      };

      const savedRecord = await insertInspection(recordToSave);
      res.status(201).json({ inspection: savedRecord });
    } catch (err) {
      await cleanupPersistedImages({
        diskPaths: createdDiskPaths,
        blobUrls: createdBlobUrls,
      });
      const errorObj = err as Error & { statusCode?: number; code?: string };
      if (errorObj.code === 'ER_DUP_ENTRY') {
        res.status(409).json({ error: 'An inspection with this ID already exists.' });
        return;
      }
      const status = errorObj.statusCode || 500;
      res
        .status(status >= 400 && status < 600 ? status : 500)
        .json({ error: sanitizeServerMessage(errorObj.message || 'Failed to save inspection.') });
    }
  });

  app.get('/api/inspections/:id', async (req: Request, res: Response) => {
    try {
      const id = (req.params.id || '').trim();
      if (!id || !/^[A-Za-z0-9_-]{3,64}$/.test(id)) {
        res.status(400).json({ error: 'Invalid inspection id.' });
        return;
      }
      const inspection = await getInspectionById(id);
      if (!inspection) {
        res.status(404).json({ error: 'Inspection record not found.' });
        return;
      }
      res.json({ inspection });
    } catch (err) {
      const errorObj = err as Error & { statusCode?: number };
      const status = errorObj.statusCode || 500;
      res
        .status(status >= 400 && status < 600 ? status : 500)
        .json({ error: sanitizeServerMessage(errorObj.message || 'Failed to load inspection.') });
    }
  });

  app.get('/api/dashboard/stats', async (_req: Request, res: Response) => {
    try {
      const stats = await getDashboardStats();
      res.json(stats);
    } catch (err) {
      const errorObj = err as Error & { statusCode?: number };
      const status = errorObj.statusCode || 500;
      res
        .status(status >= 400 && status < 600 ? status : 500)
        .json({ error: sanitizeServerMessage(errorObj.message || 'Failed to load dashboard stats.') });
    }
  });

  app.get('/api/cells/:cellId/progression', async (req: Request, res: Response) => {
    try {
      const cellId = (req.params.cellId || '').trim().toUpperCase();
      if (!cellId || cellId.length > 64) {
        res.status(400).json({ error: 'Invalid cellId parameter.' });
        return;
      }
      const progression = await getCellProgression(cellId);
      res.json(progression);
    } catch (err) {
      const errorObj = err as Error & { statusCode?: number };
      const status = errorObj.statusCode || 500;
      res
        .status(status >= 400 && status < 600 ? status : 500)
        .json({ error: sanitizeServerMessage(errorObj.message || 'Failed to load progression history.') });
    }
  });
}

export function createApiApp(): express.Express {
  const app = express();
  app.use(express.json({ limit: '32mb' }));
  registerApiRoutes(app);
  return app;
}
