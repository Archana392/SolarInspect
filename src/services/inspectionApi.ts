import { PRESET_DEFECT_TEMPLATES } from '../data/sampleInspections';
import type { DetectedDefect, InspectionRecord, SampleElPreset } from '../types/inspection';
import { computeDefectCounts, evaluateCellQuality, resolvePrimaryCategory } from './qualityEngine';

export interface AnalyzeImagePayload {
  imageUrl: string;
  originalCameraUrl?: string;
  imageName: string;
  cellId: string;
  moduleRef: string;
  operatorNote: string;
  presetType?: SampleElPreset['presetType'];
}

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
  waferCoveragePercent: number;
  luminanceSpread: number;
  regions: PixelRegionHint[];
}

interface BackendAnalyzeResponse {
  imageType?: string;
  analysisSummary?: string;
  defects?: DetectedDefect[];
  error?: string;
}

/**
 * Area/box-averages an RGBA buffer into a 144x144 luminance grid to prevent
 * grid-finger Moire aliasing during large image downsampling, then computes
 * spatial dark-zone and true diagonal-crack telemetry across the active wafer.
 */
export function extractElPixelTelemetryFromRgba(
  data: Uint8ClampedArray,
  width: number,
  height: number
): PixelTelemetryPayload {
  const sampleSize = 144;
  if (width <= 0 || height <= 0 || data.length < width * height * 4) {
    return { waferCoveragePercent: 0, luminanceSpread: 0, regions: [] };
  }

  const lum = new Float32Array(sampleSize * sampleSize);
  const scaleX = width / sampleSize;
  const scaleY = height / sampleSize;

  for (let dy = 0; dy < sampleSize; dy++) {
    const sy0 = Math.min(height - 1, Math.floor(dy * scaleY));
    const sy1 = Math.min(height - 1, Math.max(sy0, Math.floor((dy + 1) * scaleY) - 1));
    for (let dx = 0; dx < sampleSize; dx++) {
      const sx0 = Math.min(width - 1, Math.floor(dx * scaleX));
      const sx1 = Math.min(width - 1, Math.max(sx0, Math.floor((dx + 1) * scaleX) - 1));

      let sum = 0;
      let pxCount = 0;
      for (let sy = sy0; sy <= sy1; sy++) {
        const rowOffset = sy * width * 4;
        for (let sx = sx0; sx <= sx1; sx++) {
          const idx = rowOffset + sx * 4;
          sum += 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
          pxCount++;
        }
      }
      lum[dy * sampleSize + dx] = pxCount > 0 ? sum / pxCount : 0;
    }
  }

  // Detect active wafer bounding box (ignoring dark outer border)
  let minX = sampleSize;
  let maxX = 0;
  let minY = sampleSize;
  let maxY = 0;
  let activeCount = 0;

  for (let y = 2; y < sampleSize - 2; y++) {
    for (let x = 2; x < sampleSize - 2; x++) {
      const v = lum[y * sampleSize + x];
      if (v > 24) {
        activeCount++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (activeCount < 100 || maxX - minX < 24 || maxY - minY < 24) {
    return { waferCoveragePercent: 0, luminanceSpread: 0, regions: [] };
  }

  // Trim 6% inset inside wafer border to avoid chamfered corner black margins
  const insetX = Math.floor((maxX - minX) * 0.06);
  const insetY = Math.floor((maxY - minY) * 0.06);
  const bx0 = minX + insetX;
  const bx1 = maxX - insetX;
  const by0 = minY + insetY;
  const by1 = maxY - insetY;

  const interiorVals: number[] = [];
  for (let y = by0; y <= by1; y++) {
    for (let x = bx0; x <= bx1; x++) {
      interiorVals.push(lum[y * sampleSize + x]);
    }
  }
  interiorVals.sort((a, b) => a - b);
  const p75 = interiorVals[Math.floor(interiorVals.length * 0.75)] || 128;
  const p15 = interiorVals[Math.floor(interiorVals.length * 0.15)] || 0;
  const luminanceSpread = Number(((p75 - p15) / Math.max(40, p75)).toFixed(3));

  const gridN = 6;
  const bw = Math.max(1, bx1 - bx0 + 1);
  const bh = Math.max(1, by1 - by0 + 1);
  const cellW = bw / gridN;
  const cellH = bh / gridN;
  const regions: PixelRegionHint[] = [];

  for (let gy = 0; gy < gridN; gy++) {
    for (let gx = 0; gx < gridN; gx++) {
      const xStart = Math.floor(bx0 + gx * cellW);
      const xEnd = Math.min(bx1, Math.floor(bx0 + (gx + 1) * cellW));
      const yStart = Math.floor(by0 + gy * cellH);
      const yEnd = Math.min(by1, Math.floor(by0 + (gy + 1) * cellH));

      let sumLum = 0;
      let darkPixels = 0;
      let diagCrackPixels = 0;
      let count = 0;

      for (let y = yStart + 2; y <= yEnd - 2; y++) {
        for (let x = xStart + 2; x <= xEnd - 2; x++) {
          const c = lum[y * sampleSize + x];
          sumLum += c;
          count++;
          if (c < p75 * 0.52) {
            darkPixels++;
          }
          // Compare diagonal dark-line ridge against orthogonal grid-finger / busbar ridges
          const d1 =
            (lum[(y - 2) * sampleSize + (x - 2)] + lum[(y + 2) * sampleSize + (x + 2)]) / 2 - c;
          const d2 =
            (lum[(y - 2) * sampleSize + (x + 2)] + lum[(y + 2) * sampleSize + (x - 2)]) / 2 - c;
          const orthH =
            (lum[y * sampleSize + (x - 2)] + lum[y * sampleSize + (x + 2)]) / 2 - c;
          const orthV =
            (lum[(y - 2) * sampleSize + x] + lum[(y + 2) * sampleSize + x]) / 2 - c;
          const ridge = Math.max(d1, d2);
          if (ridge > Math.max(18, p75 * 0.14) && ridge > Math.max(orthH, orthV) + 8) {
            diagCrackPixels++;
          }
        }
      }

      if (count === 0) continue;
      const mean = sumLum / count;
      const darkRatio = darkPixels / count;
      const crackRatio = diagCrackPixels / count;

      const xPct = Number(((xStart / sampleSize) * 100).toFixed(1));
      const yPct = Number(((yStart / sampleSize) * 100).toFixed(1));
      const wPct = Number((((xEnd - xStart) / sampleSize) * 100).toFixed(1));
      const hPct = Number((((yEnd - yStart) / sampleSize) * 100).toFixed(1));

      if (darkRatio >= 0.34 && mean < p75 * 0.62) {
        regions.push({
          kind: 'dark_zone',
          x: xPct,
          y: yPct,
          width: wPct,
          height: hPct,
          strength: Number(Math.min(0.95, 0.35 + darkRatio * 0.7).toFixed(2)),
          areaPercent: Number(((darkRatio * wPct * hPct) / 100).toFixed(1)),
        });
      } else if (crackRatio >= 0.055) {
        regions.push({
          kind: 'crack_cluster',
          x: xPct,
          y: yPct,
          width: wPct,
          height: hPct,
          strength: Number(Math.min(0.92, 0.3 + crackRatio * 3.2).toFixed(2)),
          areaPercent: Number(Math.max(1.1, (crackRatio * wPct * hPct) / 20).toFixed(1)),
        });
      }
    }
  }

  // Cap at 8 regions while ensuring strong dark zones cannot completely crowd out crack clusters
  const maxRegions = 8;
  const darkZones = regions
    .filter((r) => r.kind === 'dark_zone')
    .sort((a, b) => b.strength - a.strength);
  const crackClusters = regions
    .filter((r) => r.kind === 'crack_cluster')
    .sort((a, b) => b.strength - a.strength);

  let selectedRegions: PixelRegionHint[];
  if (darkZones.length > 0 && crackClusters.length > 0) {
    const reservedCrackCount = Math.min(3, crackClusters.length);
    const darkTake = Math.min(darkZones.length, maxRegions - reservedCrackCount);
    const crackTake = Math.min(crackClusters.length, maxRegions - darkTake);
    selectedRegions = [
      ...darkZones.slice(0, darkTake),
      ...crackClusters.slice(0, crackTake),
    ].sort((a, b) => b.strength - a.strength);
  } else {
    selectedRegions = regions.sort((a, b) => b.strength - a.strength).slice(0, maxRegions);
  }

  return {
    waferCoveragePercent: Number(((activeCount / (sampleSize * sampleSize)) * 100).toFixed(1)),
    luminanceSpread,
    regions: selectedRegions,
  };
}

function extractElPixelTelemetry(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number
): PixelTelemetryPayload {
  const { data } = ctx.getImageData(0, 0, width, height);
  return extractElPixelTelemetryFromRgba(data, width, height);
}

/**
 * Normalizes uploaded images into a clean JPEG/PNG data URL (<= 1600px) and computes
 * spatial wafer luminance telemetry for cross-checking uploaded images.
 */
async function prepareImagePayloadForBackend(
  imageUrl: string,
  maxDataUrlBytes = 2_800_000
): Promise<{
  imageDataUrl: string;
  pixelTelemetry: PixelTelemetryPayload;
}> {
  const supportedMatch = imageUrl.match(/^data:image\/(?:jpeg|jpg|png|webp);base64,/);

  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const maxDim = 1600;
      const scale = Math.min(1, maxDim / Math.max(1, img.naturalWidth, img.naturalHeight));
      const width = Math.max(1, Math.round(img.naturalWidth * scale));
      const height = Math.max(1, Math.round(img.naturalHeight * scale));

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        if (supportedMatch) {
          resolve({
            imageDataUrl: imageUrl,
            pixelTelemetry: { waferCoveragePercent: 0, luminanceSpread: 0, regions: [] },
          });
        } else {
          reject(new Error('Could not initialize image encoder for upload.'));
        }
        return;
      }

      ctx.drawImage(img, 0, 0, width, height);
      const pixelTelemetry = extractElPixelTelemetry(ctx, width, height);

      const needsResize = img.naturalWidth > maxDim || img.naturalHeight > maxDim;
      let finalDataUrl =
        supportedMatch && !needsResize && imageUrl.length <= maxDataUrlBytes
          ? imageUrl
          : canvas.toDataURL('image/jpeg', 0.92);

      for (const quality of [0.85, 0.76, 0.66]) {
        if (finalDataUrl.length <= maxDataUrlBytes) break;
        finalDataUrl = canvas.toDataURL('image/jpeg', quality);
      }

      if (finalDataUrl.length > maxDataUrlBytes && Math.max(width, height) > 1200) {
        const downScale = 1200 / Math.max(width, height);
        const smallCanvas = document.createElement('canvas');
        smallCanvas.width = Math.max(1, Math.round(width * downScale));
        smallCanvas.height = Math.max(1, Math.round(height * downScale));
        const sctx = smallCanvas.getContext('2d');
        if (sctx) {
          sctx.drawImage(canvas, 0, 0, smallCanvas.width, smallCanvas.height);
          for (const quality of [0.82, 0.7, 0.6]) {
            finalDataUrl = smallCanvas.toDataURL('image/jpeg', quality);
            if (finalDataUrl.length <= maxDataUrlBytes) break;
          }
        }
      }

      resolve({
        imageDataUrl: finalDataUrl,
        pixelTelemetry,
      });
    };
    img.onerror = () => {
      if (supportedMatch) {
        resolve({
          imageDataUrl: imageUrl,
          pixelTelemetry: { waferCoveragePercent: 0, luminanceSpread: 0, regions: [] },
        });
      } else {
        reject(new Error('Unable to decode the uploaded image format in this browser.'));
      }
    };
    img.src = imageUrl;
  });
}

export interface DashboardStatsPayload {
  summary: {
    total: number;
    healthy: number;
    defective: number;
    avgScore: number;
    passRate: number;
    uniqueCells: number;
  };
  defectDistribution: Array<{ category: string; count: number }>;
  monthlyStats: Array<{
    month: string;
    healthy: number;
    defective: number;
    total: number;
  }>;
  recentInspections: InspectionRecord[];
}

export async function fetchInspections(): Promise<InspectionRecord[]> {
  const response = await fetch('/api/inspections');
  const data = (await response.json().catch(() => ({}))) as {
    inspections?: InspectionRecord[];
    error?: string;
  };
  if (!response.ok) {
    throw new Error(
      data.error || `Failed to load inspections (HTTP ${response.status}).`
    );
  }
  return Array.isArray(data.inspections) ? data.inspections : [];
}

export async function fetchDashboardStats(): Promise<DashboardStatsPayload> {
  const response = await fetch('/api/dashboard/stats');
  const data = (await response.json().catch(() => ({}))) as DashboardStatsPayload & {
    error?: string;
  };
  if (!response.ok) {
    throw new Error(
      data.error || `Failed to load dashboard statistics (HTTP ${response.status}).`
    );
  }
  return data;
}

export async function fetchCellProgression(cellId: string): Promise<{
  cellId: string;
  inspections: InspectionRecord[];
}> {
  const response = await fetch(
    `/api/cells/${encodeURIComponent(cellId)}/progression`
  );
  const data = (await response.json().catch(() => ({}))) as {
    cellId?: string;
    inspections?: InspectionRecord[];
    error?: string;
  };
  if (!response.ok) {
    throw new Error(
      data.error || `Failed to load cell progression (HTTP ${response.status}).`
    );
  }
  return {
    cellId: data.cellId || cellId,
    inspections: Array.isArray(data.inspections) ? data.inspections : [],
  };
}

export async function saveInspectionRecord(
  record: InspectionRecord
): Promise<InspectionRecord> {
  const response = await fetch('/api/inspections', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(record),
  });
  const data = (await response.json().catch(() => ({}))) as {
    inspection?: InspectionRecord;
    error?: string;
  };
  if (!response.ok || !data.inspection) {
    throw new Error(
      data.error || `Failed to save inspection record (HTTP ${response.status}).`
    );
  }
  return data.inspection;
}

export async function runInspectionAnalysis(
  payload: AnalyzeImagePayload
): Promise<InspectionRecord> {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const dateLabel = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
  const randomSuffix = Math.floor(1200 + Math.random() * 8700);

  let defects: DetectedDefect[];
  let analysisSource: InspectionRecord['analysisSource'];
  let defaultNote = 'Interactive EL inspection session.';
  let persistedImageUrl = payload.imageUrl;
  let persistedCameraUrl = payload.originalCameraUrl;

  if (payload.presetType) {
    await new Promise((resolve) => setTimeout(resolve, 450));
    defects = PRESET_DEFECT_TEMPLATES[payload.presetType].map((d, idx) => ({
      ...d,
      id: `sim-${Date.now()}-${idx}`,
    }));
    analysisSource = 'Simulated Demo Model (PV-Vision Stub)';
    defaultNote = `DEMO/SAMPLE preset run (${payload.presetType}).`;
  } else {
    const isCameraCapture = Boolean(payload.originalCameraUrl);
    const analysisSourceImage = payload.originalCameraUrl || payload.imageUrl;
    const perImageLimit = isCameraCapture ? 1_700_000 : 2_800_000;
    const prepared = await prepareImagePayloadForBackend(analysisSourceImage, perImageLimit);
    const response = await fetch('/api/inspections/analyze', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        imageDataUrl: prepared.imageDataUrl,
        imageName: payload.imageName,
        operatorNote: payload.operatorNote,
        pixelTelemetry: prepared.pixelTelemetry,
        captureSource: isCameraCapture ? 'camera_rgb_to_el' : 'el_upload',
      }),
    });

    const data = (await response.json().catch(() => ({}))) as BackendAnalyzeResponse;
    if (!response.ok) {
      throw new Error(
        data.error || `Backend analysis request failed (HTTP ${response.status}).`
      );
    }

    defects = Array.isArray(data.defects) ? data.defects : [];
    analysisSource = isCameraCapture
      ? 'Gemini Vision Analyzer (Camera -> EL)'
      : 'Gemini Vision EL Analyzer';
    if (data.analysisSummary) {
      defaultNote = data.analysisSummary;
    }

    if (isCameraCapture) {
      const preparedEl = await prepareImagePayloadForBackend(payload.imageUrl, perImageLimit);
      persistedImageUrl = preparedEl.imageDataUrl;
      persistedCameraUrl = prepared.imageDataUrl;
    } else {
      persistedImageUrl = prepared.imageDataUrl;
      persistedCameraUrl = undefined;
    }
  }

  const record: InspectionRecord = {
    id: `INS-${now.getFullYear()}-${randomSuffix}`,
    cellId: payload.cellId.trim().toUpperCase() || `CELL-${randomSuffix}`,
    moduleRef: payload.moduleRef.trim().toUpperCase() || 'MOD-LAB-01',
    timestamp: now.toISOString(),
    dateLabel,
    imageUrl: persistedImageUrl,
    originalCameraUrl: persistedCameraUrl,
    imageName: payload.imageName,
    analysisSource,
    isSampleRecord: Boolean(payload.presetType),
    operatorNote: payload.operatorNote.trim() || defaultNote,
    defects,
    primaryCategory: resolvePrimaryCategory(defects),
    defectCounts: computeDefectCounts(defects),
    assessment: evaluateCellQuality(defects),
  };

  return saveInspectionRecord(record);
}

