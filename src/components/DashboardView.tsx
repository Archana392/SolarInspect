import { useMemo } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts';
import { ArrowUpRight, Plus, CheckCircle2, AlertTriangle, XCircle } from 'lucide-react';
import type { InspectionRecord } from '../types/inspection';

interface DashboardViewProps {
  inspections: InspectionRecord[];
  onOpenInspection: (inspectionId: string) => void;
  onStartNewInspection: () => void;
  onNavigateHistory: () => void;
}

export function DashboardView({
  inspections,
  onOpenInspection,
  onStartNewInspection,
  onNavigateHistory,
}: DashboardViewProps) {
  const stats = useMemo(() => {
    const total = inspections.length;
    const sampleCount = inspections.filter((r) => r.isSampleRecord).length;
    const realCount = total - sampleCount;
    const healthy = inspections.filter((r) => r.defectCounts.total === 0).length;
    const defective = total - healthy;
    const avgScore =
      total > 0
        ? Math.round(
            inspections.reduce((sum, r) => sum + r.assessment.score, 0) / total
          )
        : 0;
    const passRate = total > 0 ? Math.round((healthy / total) * 100) : 0;

    return { total, realCount, sampleCount, healthy, defective, avgScore, passRate };
  }, [inspections]);

  const defectDistributionData = useMemo(() => {
    let microcracks = 0;
    let inactive = 0;
    let broken = 0;
    let finger = 0;
    let healthyCells = 0;

    for (const r of inspections) {
      if (r.defectCounts.total === 0) {
        healthyCells += 1;
      } else {
        microcracks += r.defectCounts.microcracks;
        inactive += r.defectCounts.inactiveRegions;
        broken += r.defectCounts.brokenCells;
        finger += r.defectCounts.fingerInterruptions;
      }
    }

    return [
      { category: 'Healthy Cells', count: healthyCells, fill: '#15803D' },
      { category: 'Microcracks', count: microcracks, fill: '#D97706' },
      { category: 'Inactive Regions', count: inactive, fill: '#EA580C' },
      { category: 'Broken Cells', count: broken, fill: '#DC2626' },
      { category: 'Finger Breaks', count: finger, fill: '#0F2D52' },
    ];
  }, [inspections]);

  const monthlyStatsData = useMemo(() => {
    const bucketMap = new Map<
      string,
      { month: string; healthy: number; defective: number; total: number }
    >();

    const sorted = [...inspections].sort((a, b) =>
      a.timestamp.localeCompare(b.timestamp)
    );

    for (const r of sorted) {
      const monthKey = r.dateLabel.slice(0, 7); // YYYY-MM
      const existing = bucketMap.get(monthKey) || {
        month: monthKey,
        healthy: 0,
        defective: 0,
        total: 0,
      };
      if (r.defectCounts.total === 0) existing.healthy += 1;
      else existing.defective += 1;
      existing.total += 1;
      bucketMap.set(monthKey, existing);
    }

    return Array.from(bucketMap.values());
  }, [inspections]);

  const recentInspections = useMemo(() => {
    return [...inspections]
      .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
      .slice(0, 6);
  }, [inspections]);

  return (
    <div className="flex flex-col gap-6">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
            Inspection Operations Overview
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Electroluminescence (EL) photovoltaic cell quality metrics and recent inspection activity.
          </p>
        </div>

        <button
          type="button"
          onClick={onStartNewInspection}
          className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-[#0F2D52] hover:bg-[#163A6B] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          Upload & Analyse EL Image
        </button>
      </div>

      {/* 4-Column KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="text-xs font-medium text-slate-500">Total Inspections</div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-3xl font-bold font-mono tabular-nums text-slate-900">
              {stats.total}
            </span>
            <span className="text-xs font-mono text-slate-500">EL scans logged</span>
          </div>
          <div className="mt-2 text-xs text-slate-500">
            {stats.sampleCount > 0
              ? `${stats.realCount} real · ${stats.sampleCount} demo/sample · ${new Set(inspections.map((i) => i.cellId)).size} unique cells`
              : `Session dataset · ${new Set(inspections.map((i) => i.cellId)).size} unique cells`}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="text-xs font-medium text-slate-500">Defective Cells Detected</div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-3xl font-bold font-mono tabular-nums text-red-700">
              {stats.defective}
            </span>
            <span className="text-xs font-mono text-red-700">
              {stats.total > 0 ? Math.round((stats.defective / stats.total) * 100) : 0}% of total
            </span>
          </div>
          <div className="mt-2 text-xs text-slate-500">
            Grade B & Grade C cells flagged
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="text-xs font-medium text-slate-500">Healthy Cells</div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-3xl font-bold font-mono tabular-nums text-emerald-700">
              {stats.healthy}
            </span>
            <span className="text-xs font-mono text-emerald-700">
              {stats.passRate}% pass rate
            </span>
          </div>
          <div className="mt-2 text-xs text-slate-500">
            Grade A · Zero defects observed
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="text-xs font-medium text-slate-500">Mean Quality Score</div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-3xl font-bold font-mono tabular-nums text-[#0F2D52]">
              {stats.avgScore}
              <span className="text-base font-normal text-slate-400 ml-1">/ 100</span>
            </span>
            <span className="text-xs font-mono text-slate-500">Rule index</span>
          </div>
          <div className="mt-2 text-xs text-slate-500">
            Across all recorded EL evaluations
          </div>
        </div>
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-6 bg-white border border-slate-200 rounded-lg p-5 flex flex-col gap-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Defect Distribution
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Count of detected defect instances and defect-free cells
              </p>
            </div>
          </div>

          <div className="h-[270px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={defectDistributionData}
                margin={{ top: 8, right: 16, left: -12, bottom: 8 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis
                  dataKey="category"
                  tick={{ fill: '#475569', fontSize: 11 }}
                  axisLine={{ stroke: '#CBD5E1' }}
                  tickLine={false}
                />
                <YAxis
                  allowDecimals={false}
                  tick={{ fill: '#475569', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#FFFFFF',
                    borderColor: '#CBD5E1',
                    borderRadius: '6px',
                    fontSize: '12px',
                  }}
                />
                <Bar dataKey="count" name="Count" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="lg:col-span-6 bg-white border border-slate-200 rounded-lg p-5 flex flex-col gap-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Inspection Statistics by Period
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Monthly comparison of healthy vs defective solar cell scans
              </p>
            </div>
          </div>

          <div className="h-[270px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={monthlyStatsData}
                margin={{ top: 8, right: 16, left: -12, bottom: 8 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis
                  dataKey="month"
                  tick={{ fill: '#475569', fontSize: 11 }}
                  axisLine={{ stroke: '#CBD5E1' }}
                  tickLine={false}
                />
                <YAxis
                  allowDecimals={false}
                  tick={{ fill: '#475569', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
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
                <Bar
                  dataKey="healthy"
                  name="Healthy Cells"
                  stackId="a"
                  fill="#15803D"
                  radius={[0, 0, 0, 0]}
                />
                <Bar
                  dataKey="defective"
                  name="Defective Cells"
                  stackId="a"
                  fill="#0F2D52"
                  radius={[4, 4, 0, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Recent Inspection Activities Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Recent Inspection Activities
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Latest EL inspections recorded in the current workspace session
            </p>
          </div>
          <button
            type="button"
            onClick={onNavigateHistory}
            className="text-xs font-semibold text-[#0F2D52] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
          >
            View All History
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <th className="py-3 px-4">Inspection ID</th>
                <th className="py-3 px-4">Cell / Module</th>
                <th className="py-3 px-4">Date</th>
                <th className="py-3 px-4">Primary Category</th>
                <th className="py-3 px-4 text-right">Defects</th>
                <th className="py-3 px-4">Quality Assessment</th>
                <th className="py-3 px-4 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-sm">
              {recentInspections.map((record) => {
                const gradeStyle =
                  record.assessment.grade === 'Grade A'
                    ? 'text-emerald-700'
                    : record.assessment.grade === 'Grade B'
                    ? 'text-amber-700'
                    : 'text-red-700';

                const GradeIcon =
                  record.assessment.grade === 'Grade A'
                    ? CheckCircle2
                    : record.assessment.grade === 'Grade B'
                    ? AlertTriangle
                    : XCircle;

                return (
                  <tr
                    key={record.id}
                    className="hover:bg-slate-50/80 transition-colors"
                  >
                    <td className="py-2.5 px-4 font-mono text-xs font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                      <span>{record.id}</span>
                      {record.isSampleRecord && (
                        <span className="ml-1.5 inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-sans font-semibold bg-amber-100 text-amber-800 border border-amber-200">
                          DEMO
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-4 whitespace-nowrap">
                      <span className="font-mono text-xs font-semibold text-slate-800">
                        {record.cellId}
                      </span>
                      <span className="text-slate-400 mx-1.5">·</span>
                      <span className="text-xs text-slate-500 font-mono">
                        {record.moduleRef}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                      {record.dateLabel}
                    </td>
                    <td className="py-2.5 px-4 text-xs font-medium text-slate-800 whitespace-nowrap">
                      {record.primaryCategory}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-xs tabular-nums text-right text-slate-900">
                      {record.defectCounts.total}
                    </td>
                    <td className="py-2.5 px-4 whitespace-nowrap">
                      <span className={`inline-flex items-center gap-1.5 text-xs font-semibold ${gradeStyle}`}>
                        <GradeIcon className="w-3.5 h-3.5 shrink-0" />
                        {record.assessment.grade} · {record.assessment.score}/100
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => onOpenInspection(record.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-[#0F2D52] hover:bg-slate-100 rounded transition-colors cursor-pointer"
                      >
                        Open
                        <ArrowUpRight className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
