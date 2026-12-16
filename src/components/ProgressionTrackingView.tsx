import { useEffect, useMemo, useState } from 'react';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts';
import {
  TrendingUp,
  TrendingDown,
  Minus,
  Plus,
  FileDown,
  AlertCircle,
} from 'lucide-react';
import { compareInspections } from '../services/qualityEngine';
import type { InspectionRecord } from '../types/inspection';
import { ElImageAnnotator } from './ElImageAnnotator';

interface ProgressionTrackingViewProps {
  inspections: InspectionRecord[];
  initialCellId?: string | null;
  onStartNewForCell: () => void;
  onDownloadPdf: (record: InspectionRecord, withProgression: boolean) => void;
  isGeneratingPdf?: boolean;
}

export function ProgressionTrackingView({
  inspections,
  initialCellId = null,
  onStartNewForCell,
  onDownloadPdf,
  isGeneratingPdf = false,
}: ProgressionTrackingViewProps) {
  // Group inspections by cellId sorted chronologically
  const cellGroups = useMemo(() => {
    const map = new Map<string, InspectionRecord[]>();
    for (const r of inspections) {
      const list = map.get(r.cellId) || [];
      list.push(r);
      map.set(r.cellId, list);
    }
    for (const [key, list] of map.entries()) {
      list.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
      map.set(key, list);
    }
    return map;
  }, [inspections]);

  const cellOptions = useMemo(() => {
    return Array.from(cellGroups.entries())
      .map(([cellId, records]) => ({
        cellId,
        moduleRef: records[records.length - 1].moduleRef,
        count: records.length,
      }))
      .sort((a, b) => b.count - a.count || a.cellId.localeCompare(b.cellId));
  }, [cellGroups]);

  const [selectedCellId, setSelectedCellId] = useState<string>(() => {
    if (initialCellId && cellGroups.has(initialCellId)) return initialCellId;
    const multi = cellOptions.find((c) => c.count >= 2);
    return multi?.cellId || cellOptions[0]?.cellId || '';
  });

  useEffect(() => {
    if (initialCellId && cellGroups.has(initialCellId)) {
      setSelectedCellId(initialCellId);
    }
  }, [initialCellId, cellGroups]);

  const cellHistory = useMemo(() => {
    return cellGroups.get(selectedCellId) || [];
  }, [cellGroups, selectedCellId]);

  const [prevId, setPrevId] = useState<string>('');
  const [currId, setCurrId] = useState<string>('');

  useEffect(() => {
    if (cellHistory.length >= 2) {
      setPrevId(cellHistory[cellHistory.length - 2].id);
      setCurrId(cellHistory[cellHistory.length - 1].id);
    } else if (cellHistory.length === 1) {
      setPrevId(cellHistory[0].id);
      setCurrId(cellHistory[0].id);
    }
  }, [cellHistory]);

  const previousRecord = useMemo(
    () => cellHistory.find((r) => r.id === prevId) || cellHistory[0] || null,
    [cellHistory, prevId]
  );

  const currentRecord = useMemo(
    () =>
      cellHistory.find((r) => r.id === currId) ||
      cellHistory[cellHistory.length - 1] ||
      null,
    [cellHistory, currId]
  );

  const comparison = useMemo(() => {
    if (!previousRecord || !currentRecord || cellHistory.length < 2) return null;
    return compareInspections(previousRecord, currentRecord);
  }, [previousRecord, currentRecord, cellHistory.length]);

  const chartData = useMemo(() => {
    return cellHistory.map((r) => ({
      date: r.dateLabel.slice(0, 10),
      inspectionId: r.id,
      score: r.assessment.score,
      defects: r.defectCounts.total,
    }));
  }, [cellHistory]);

  const statusBanner = useMemo(() => {
    if (!comparison) return null;
    if (comparison.status === 'Increased') {
      return {
        label: 'Defects Increased',
        style: 'bg-red-50 border-red-200 text-red-800',
        badgeText: 'text-red-700',
        Icon: TrendingUp,
      };
    }
    if (comparison.status === 'Decreased') {
      return {
        label: 'Defects Decreased',
        style: 'bg-emerald-50 border-emerald-200 text-emerald-800',
        badgeText: 'text-emerald-700',
        Icon: TrendingDown,
      };
    }
    return {
      label: 'Defects Unchanged',
      style: 'bg-slate-100 border-slate-300 text-slate-800',
      badgeText: 'text-slate-700',
      Icon: Minus,
    };
  }, [comparison]);

  return (
    <div className="flex flex-col gap-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
            Defect Progression Tracking
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Compare historical and current EL inspections for the same solar cell or module to monitor degradation over time.
          </p>
        </div>

        {currentRecord && (
          <button
            type="button"
            disabled={isGeneratingPdf}
            onClick={() => onDownloadPdf(currentRecord, Boolean(comparison))}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#0F2D52] hover:bg-[#163A6B] disabled:opacity-60 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FileDown className="w-4 h-4" />
            {isGeneratingPdf ? 'Generating PDF...' : 'Export Comparison PDF'}
          </button>
        )}
      </div>

      {/* Cell & Inspection Pair Selector */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="prog-cell-select" className="text-xs font-semibold text-slate-700">
            Select Solar Cell / Module
          </label>
          <select
            id="prog-cell-select"
            value={selectedCellId}
            onChange={(e) => setSelectedCellId(e.target.value)}
            className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0F2D52]"
          >
            {cellOptions.map((opt) => (
              <option key={opt.cellId} value={opt.cellId}>
                {opt.cellId} · {opt.moduleRef} ({opt.count} scans)
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="prog-prev-select" className="text-xs font-semibold text-slate-700">
            Previous Inspection (Baseline)
          </label>
          <select
            id="prog-prev-select"
            disabled={cellHistory.length < 2}
            value={previousRecord?.id || ''}
            onChange={(e) => setPrevId(e.target.value)}
            className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-md disabled:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-[#0F2D52]"
          >
            {cellHistory.map((r) => (
              <option key={r.id} value={r.id}>
                {r.dateLabel.slice(0, 10)} · {r.id} ({r.defectCounts.total} defects){r.isSampleRecord ? ' [DEMO]' : ''}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="prog-curr-select" className="text-xs font-semibold text-slate-700">
            Current Inspection (Comparison Target)
          </label>
          <select
            id="prog-curr-select"
            disabled={cellHistory.length < 2}
            value={currentRecord?.id || ''}
            onChange={(e) => setCurrId(e.target.value)}
            className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-md disabled:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-[#0F2D52]"
          >
            {cellHistory.map((r) => (
              <option key={r.id} value={r.id}>
                {r.dateLabel.slice(0, 10)} · {r.id} ({r.defectCounts.total} defects){r.isSampleRecord ? ' [DEMO]' : ''}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Single-inspection Empty Comparison State */}
      {cellHistory.length < 2 && currentRecord && (
        <div className="bg-white border border-slate-200 rounded-lg p-6 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Only 1 Inspection Recorded for {selectedCellId}
              </h2>
              <p className="text-xs text-slate-600 mt-1">
                Progression tracking requires at least two inspections for the same Cell ID. Upload a new EL image assigned to <span className="font-mono font-semibold">{selectedCellId}</span> to compare changes over time.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onStartNewForCell}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Log Follow-Up Inspection
          </button>
        </div>
      )}

      {/* Progression Verdict Banner & Delta Cards */}
      {comparison && statusBanner && (
        <>
          <div className={`border rounded-lg p-5 flex flex-wrap items-center justify-between gap-4 ${statusBanner.style}`}>
            <div className="flex items-start gap-3">
              <statusBanner.Icon className={`w-6 h-6 shrink-0 mt-0.5 ${statusBanner.badgeText}`} />
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-base font-bold">{statusBanner.label}</h2>
                  <span className="text-xs font-mono">
                    · {comparison.previous.id} vs {comparison.current.id}
                  </span>
                </div>
                <p className="text-sm mt-1 opacity-90">{comparison.summary}</p>
              </div>
            </div>

            <div className="flex items-center gap-6 font-mono tabular-nums shrink-0">
              <div>
                <div className="text-[11px] opacity-75">Defect Delta</div>
                <div className="text-lg font-bold">
                  {comparison.defectCountDelta > 0
                    ? `+${comparison.defectCountDelta}`
                    : comparison.defectCountDelta}
                </div>
              </div>
              <div>
                <div className="text-[11px] opacity-75">Score Delta</div>
                <div className="text-lg font-bold">
                  {comparison.scoreDelta > 0
                    ? `+${comparison.scoreDelta}`
                    : comparison.scoreDelta}{' '}
                  pts
                </div>
              </div>
              <div>
                <div className="text-[11px] opacity-75">Inactive Area</div>
                <div className="text-lg font-bold">
                  {comparison.inactiveAreaDelta > 0
                    ? `+${comparison.inactiveAreaDelta}%`
                    : `${comparison.inactiveAreaDelta}%`}
                </div>
              </div>
            </div>
          </div>

          {/* Side-by-Side Visual EL Comparison */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col gap-3">
              <div className="flex items-center justify-between border-b border-slate-200 pb-3">
                <div>
                  <span className="text-xs font-medium text-slate-500">Previous Scan</span>
                  <h3 className="text-sm font-bold font-mono text-slate-900">
                    {comparison.previous.id} · {comparison.previous.dateLabel}
                  </h3>
                </div>
                <div className="text-right font-mono tabular-nums">
                  <div className="text-xs font-semibold text-slate-900">
                    {comparison.previous.assessment.grade} ({comparison.previous.assessment.score}/100)
                  </div>
                  <div className="text-xs text-slate-500">
                    {comparison.previous.defectCounts.total} defects
                  </div>
                </div>
              </div>
              <ElImageAnnotator
                imageUrl={comparison.previous.imageUrl}
                imageName={comparison.previous.imageName}
                defects={comparison.previous.defects}
              />
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col gap-3">
              <div className="flex items-center justify-between border-b border-slate-200 pb-3">
                <div>
                  <span className="text-xs font-medium text-slate-500">Current Scan</span>
                  <h3 className="text-sm font-bold font-mono text-slate-900">
                    {comparison.current.id} · {comparison.current.dateLabel}
                  </h3>
                </div>
                <div className="text-right font-mono tabular-nums">
                  <div className="text-xs font-semibold text-slate-900">
                    {comparison.current.assessment.grade} ({comparison.current.assessment.score}/100)
                  </div>
                  <div className="text-xs text-slate-500">
                    {comparison.current.defectCounts.total} defects
                  </div>
                </div>
              </div>
              <ElImageAnnotator
                imageUrl={comparison.current.imageUrl}
                imageName={comparison.current.imageName}
                defects={comparison.current.defects}
              />
            </div>
          </div>

          {/* Metric Comparison Table */}
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200">
              <h2 className="text-base font-semibold text-slate-900">
                Quantitative Parameter Delta
              </h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                    <th className="py-2.5 px-4">Inspection Metric</th>
                    <th className="py-2.5 px-4 text-right">
                      Previous ({comparison.previous.dateLabel.slice(0, 10)})
                    </th>
                    <th className="py-2.5 px-4 text-right">
                      Current ({comparison.current.dateLabel.slice(0, 10)})
                    </th>
                    <th className="py-2.5 px-4 text-right">Change</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-sm font-mono tabular-nums">
                  {[
                    {
                      label: 'Total Detected Defects',
                      prev: comparison.previous.defectCounts.total,
                      curr: comparison.current.defectCounts.total,
                      unit: '',
                      invertGood: true,
                    },
                    {
                      label: 'Microcracks',
                      prev: comparison.previous.defectCounts.microcracks,
                      curr: comparison.current.defectCounts.microcracks,
                      unit: '',
                      invertGood: true,
                    },
                    {
                      label: 'Inactive Regions',
                      prev: comparison.previous.defectCounts.inactiveRegions,
                      curr: comparison.current.defectCounts.inactiveRegions,
                      unit: '',
                      invertGood: true,
                    },
                    {
                      label: 'Broken Cells',
                      prev: comparison.previous.defectCounts.brokenCells,
                      curr: comparison.current.defectCounts.brokenCells,
                      unit: '',
                      invertGood: true,
                    },
                    {
                      label: 'Quality Assessment Score',
                      prev: comparison.previous.assessment.score,
                      curr: comparison.current.assessment.score,
                      unit: ' pts',
                      invertGood: false,
                    },
                    {
                      label: 'Estimated Power Loss',
                      prev: comparison.previous.assessment.estimatedPowerLossPercent,
                      curr: comparison.current.assessment.estimatedPowerLossPercent,
                      unit: '%',
                      invertGood: true,
                    },
                  ].map((row) => {
                    const diff = Number((row.curr - row.prev).toFixed(1));
                    const diffColor =
                      diff === 0
                        ? 'text-slate-500'
                        : row.invertGood
                        ? diff > 0
                          ? 'text-red-700'
                          : 'text-emerald-700'
                        : diff > 0
                        ? 'text-emerald-700'
                        : 'text-red-700';

                    return (
                      <tr key={row.label} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-4 font-sans font-medium text-slate-800">
                          {row.label}
                        </td>
                        <td className="py-2.5 px-4 text-right text-slate-600">
                          {row.prev}
                          {row.unit}
                        </td>
                        <td className="py-2.5 px-4 text-right font-semibold text-slate-900">
                          {row.curr}
                          {row.unit}
                        </td>
                        <td className={`py-2.5 px-4 text-right font-semibold ${diffColor}`}>
                          {diff > 0 ? `+${diff}` : diff}
                          {row.unit}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* Historical Timeline Chart */}
      {chartData.length >= 1 && (
        <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Historical Comparison Timeline — <span className="font-mono">{selectedCellId}</span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Quality Assessment Score (0–100) and Total Defect Count across all inspections
            </p>
          </div>

          <div className="h-[280px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart
                data={chartData}
                margin={{ top: 10, right: 20, left: -8, bottom: 8 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis
                  dataKey="date"
                  tick={{ fill: '#475569', fontSize: 11 }}
                  axisLine={{ stroke: '#CBD5E1' }}
                />
                <YAxis
                  yAxisId="left"
                  domain={[0, 100]}
                  tick={{ fill: '#0F2D52', fontSize: 11 }}
                  axisLine={false}
                />
                <YAxis
                  yAxisId="right"
                  orientation="right"
                  allowDecimals={false}
                  tick={{ fill: '#DC2626', fontSize: 11 }}
                  axisLine={false}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#FFFFFF',
                    borderColor: '#CBD5E1',
                    borderRadius: '6px',
                    fontSize: '12px',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '12px' }} />
                <Line
                  yAxisId="left"
                  type="monotone"
                  dataKey="score"
                  name="Quality Score (0-100)"
                  stroke="#0F2D52"
                  strokeWidth={2.5}
                  dot={{ r: 4, fill: '#0F2D52' }}
                  activeDot={{ r: 6 }}
                />
                <Line
                  yAxisId="right"
                  type="monotone"
                  dataKey="defects"
                  name="Detected Defects"
                  stroke="#DC2626"
                  strokeWidth={2}
                  strokeDasharray="4 4"
                  dot={{ r: 4, fill: '#DC2626' }}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}
    </div>
  );
}
