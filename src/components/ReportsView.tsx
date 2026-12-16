import { useMemo, useState } from 'react';
import { FileDown, CheckCircle2, AlertTriangle, XCircle } from 'lucide-react';
import { compareInspections } from '../services/qualityEngine';
import type { InspectionRecord } from '../types/inspection';
import { ElImageAnnotator } from './ElImageAnnotator';

interface ReportsViewProps {
  inspections: InspectionRecord[];
  onDownloadPdf: (record: InspectionRecord, withProgression: boolean) => void;
  isGeneratingPdf?: boolean;
}

export function ReportsView({
  inspections,
  onDownloadPdf,
  isGeneratingPdf = false,
}: ReportsViewProps) {
  const sortedInspections = useMemo(
    () => [...inspections].sort((a, b) => b.timestamp.localeCompare(a.timestamp)),
    [inspections]
  );

  const [selectedId, setSelectedId] = useState<string>(sortedInspections[0]?.id || '');
  const [includeProgression, setIncludeProgression] = useState<boolean>(true);

  const selectedRecord = useMemo(
    () => sortedInspections.find((r) => r.id === selectedId) || sortedInspections[0] || null,
    [sortedInspections, selectedId]
  );

  const matchedProgression = useMemo(() => {
    if (!selectedRecord) return null;
    const sameCell = inspections
      .filter((r) => r.cellId === selectedRecord.cellId)
      .sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    const idx = sameCell.findIndex((r) => r.id === selectedRecord.id);
    if (idx > 0) {
      return compareInspections(sameCell[idx - 1], selectedRecord);
    }
    return null;
  }, [inspections, selectedRecord]);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
            PDF Report Generation
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Preview and export standardized EL cell inspection reports in PDF format including annotated images and progression history.
          </p>
        </div>

        {selectedRecord && (
          <button
            type="button"
            disabled={isGeneratingPdf}
            onClick={() => onDownloadPdf(selectedRecord, includeProgression)}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-[#0F2D52] hover:bg-[#163A6B] disabled:opacity-60 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FileDown className="w-4 h-4" />
            {isGeneratingPdf ? 'Generating PDF...' : 'Generate & Download PDF'}
          </button>
        )}
      </div>

      {/* Report Configuration */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-col gap-1.5 flex-1 min-w-[280px]">
          <label htmlFor="report-inspection-select" className="text-xs font-semibold text-slate-700">
            Select Inspection Record for Report
          </label>
          <select
            id="report-inspection-select"
            value={selectedRecord?.id || ''}
            onChange={(e) => setSelectedId(e.target.value)}
            className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0F2D52]"
          >
            {sortedInspections.map((r) => (
              <option key={r.id} value={r.id}>
                {r.id} · {r.cellId} · {r.dateLabel.slice(0, 10)} · {r.assessment.grade}{r.isSampleRecord ? ' · DEMO/SAMPLE' : ''}
              </option>
            ))}
          </select>
        </div>

        <label className="inline-flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer select-none pt-4 sm:pt-0">
          <input
            type="checkbox"
            checked={includeProgression}
            onChange={(e) => setIncludeProgression(e.target.checked)}
            className="w-4 h-4 accent-[#0F2D52]"
          />
          <span>Include historical progression comparison (when prior scan exists)</span>
        </label>
      </div>

      {/* Document Preview */}
      {selectedRecord && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="bg-[#0F2D52] text-white px-6 py-5 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-lg font-bold tracking-tight">
                SolarInspect — EL Cell Inspection Report Preview
              </h2>
              <p className="text-xs text-slate-300 mt-0.5">
                {selectedRecord.analysisSource}{selectedRecord.isSampleRecord ? ' · DEMO / SAMPLE Record' : ''}
              </p>
            </div>
            <div className="text-right font-mono text-xs text-slate-200">
              <div>Report ID: {selectedRecord.id}</div>
              <div>Captured: {selectedRecord.dateLabel}</div>
            </div>
          </div>

          <div className="p-6 flex flex-col gap-6">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <div className="lg:col-span-5">
                <ElImageAnnotator
                  imageUrl={selectedRecord.imageUrl}
                  imageName={selectedRecord.imageName}
                  defects={selectedRecord.defects}
                  compact
                />
              </div>

              <div className="lg:col-span-7 flex flex-col gap-5">
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 border-b border-slate-200 pb-4">
                  <div>
                    <div className="text-xs text-slate-500">Cell / Wafer ID</div>
                    <div className="text-sm font-mono font-semibold text-slate-900 mt-0.5">
                      {selectedRecord.cellId}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">Module Reference</div>
                    <div className="text-sm font-mono font-semibold text-slate-900 mt-0.5">
                      {selectedRecord.moduleRef}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">Primary Finding</div>
                    <div className="text-sm font-semibold text-slate-900 mt-0.5">
                      {selectedRecord.primaryCategory}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
                  <div className="flex items-center gap-2">
                    {selectedRecord.assessment.grade === 'Grade A' ? (
                      <CheckCircle2 className="w-5 h-5 text-emerald-700" />
                    ) : selectedRecord.assessment.grade === 'Grade B' ? (
                      <AlertTriangle className="w-5 h-5 text-amber-700" />
                    ) : (
                      <XCircle className="w-5 h-5 text-red-700" />
                    )}
                    <span className="text-base font-bold text-slate-900">
                      {selectedRecord.assessment.grade} · {selectedRecord.assessment.status}
                    </span>
                  </div>
                  <div className="font-mono text-sm font-semibold tabular-nums text-slate-900">
                    Score: {selectedRecord.assessment.score}/100 · Est. Loss: {selectedRecord.assessment.estimatedPowerLossPercent}%
                  </div>
                </div>

                <p className="text-sm text-slate-700 leading-relaxed">
                  {selectedRecord.assessment.summary} {selectedRecord.assessment.recommendation}
                </p>

                {includeProgression && (
                  <div className="border border-slate-200 rounded-md p-4 bg-slate-50">
                    <h3 className="text-xs font-semibold text-slate-900 mb-1.5">
                      Historical Progression Section
                    </h3>
                    {matchedProgression ? (
                      <p className="text-xs text-slate-700 leading-relaxed">
                        Comparison with prior scan <span className="font-mono font-semibold">{matchedProgression.previous.id}</span> ({matchedProgression.previous.dateLabel.slice(0, 10)}): Defects{' '}
                        <strong>{matchedProgression.status}</strong> ({matchedProgression.defectCountDelta >= 0 ? `+${matchedProgression.defectCountDelta}` : matchedProgression.defectCountDelta} defects, {matchedProgression.scoreDelta >= 0 ? `+${matchedProgression.scoreDelta}` : matchedProgression.scoreDelta} pts score change).
                      </p>
                    ) : (
                      <p className="text-xs text-slate-500">
                        No earlier inspection record exists for {selectedRecord.cellId}; PDF will contain single-inspection assessment only.
                      </p>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
