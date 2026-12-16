import { useMemo, useState } from 'react';
import {
  Search,
  ArrowUpRight,
  FileDown,
  CheckCircle2,
  AlertTriangle,
  XCircle,
} from 'lucide-react';
import type { DefectCategory, InspectionRecord, QualityGrade } from '../types/inspection';

interface InspectionHistoryViewProps {
  inspections: InspectionRecord[];
  onOpenInspection: (inspectionId: string) => void;
  onDownloadPdf: (record: InspectionRecord) => void;
  isGeneratingPdf?: boolean;
}

export function InspectionHistoryView({
  inspections,
  onOpenInspection,
  onDownloadPdf,
  isGeneratingPdf = false,
}: InspectionHistoryViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [gradeFilter, setGradeFilter] = useState<'ALL' | QualityGrade>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | DefectCategory>('ALL');

  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return [...inspections]
      .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
      .filter((r) => {
        if (gradeFilter !== 'ALL' && r.assessment.grade !== gradeFilter) return false;
        if (categoryFilter !== 'ALL' && r.primaryCategory !== categoryFilter) return false;
        if (!q) return true;
        return (
          r.id.toLowerCase().includes(q) ||
          r.cellId.toLowerCase().includes(q) ||
          r.moduleRef.toLowerCase().includes(q) ||
          r.imageName.toLowerCase().includes(q) ||
          r.primaryCategory.toLowerCase().includes(q)
        );
      });
  }, [inspections, searchQuery, gradeFilter, categoryFilter]);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
          Inspection History
        </h1>
        <p className="text-sm text-slate-600 mt-0.5">
          Browse all recorded solar-cell EL inspections, filter by quality grade or defect class, and open full results or export PDF reports.
        </p>
      </div>

      {/* Filter & Search Toolbar */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="relative flex-1 min-w-[240px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by Inspection ID, Cell ID, or Module..."
            className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0F2D52]"
          />
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {/* Interactive Grade Segmented Filter */}
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md">
            {(['ALL', 'Grade A', 'Grade B', 'Grade C'] as const).map((grade) => (
              <button
                key={grade}
                type="button"
                onClick={() => setGradeFilter(grade)}
                className={`px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  gradeFilter === grade
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {grade === 'ALL' ? 'All Grades' : grade}
              </button>
            ))}
          </div>

          <select
            aria-label="Filter by defect category"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value as 'ALL' | DefectCategory)}
            className="px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0F2D52]"
          >
            <option value="ALL">All Categories</option>
            <option value="Healthy">Healthy</option>
            <option value="Microcrack">Microcrack</option>
            <option value="Inactive Region">Inactive Region</option>
            <option value="Broken Cell">Broken Cell</option>
            <option value="Finger Interruption">Finger Interruption</option>
          </select>
        </div>
      </div>

      {/* History Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3 border-b border-slate-200 flex items-center justify-between text-xs text-slate-500">
          <span>
            Showing <strong className="font-mono text-slate-900">{filteredRecords.length}</strong> of{' '}
            <strong className="font-mono text-slate-900">{inspections.length}</strong> inspection records
          </span>
        </div>

        {filteredRecords.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            No inspection records match your current search or filter criteria.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">EL Scan</th>
                  <th className="py-3 px-4">Inspection ID</th>
                  <th className="py-3 px-4">Date & Time</th>
                  <th className="py-3 px-4">Cell / Module</th>
                  <th className="py-3 px-4">Defect Category</th>
                  <th className="py-3 px-4">Assessment</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {filteredRecords.map((record) => {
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
                    <tr key={record.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-2.5 px-4">
                        <img
                          src={record.imageUrl}
                          alt={`EL scan ${record.id}`}
                          referrerPolicy="no-referrer"
                          className="w-11 h-11 rounded object-cover bg-[#0B1220] border border-slate-200"
                        />
                      </td>
                      <td className="py-2.5 px-4 font-mono text-xs font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                        <div>{record.id}</div>
                        {record.isSampleRecord && (
                          <span className="mt-0.5 inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-sans font-semibold bg-amber-100 text-amber-800 border border-amber-200">
                            DEMO / SAMPLE
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                        {record.dateLabel}
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <div className="font-mono text-xs font-semibold text-slate-900">
                          {record.cellId}
                        </div>
                        <div className="font-mono text-[11px] text-slate-500">
                          {record.moduleRef}
                        </div>
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <div className="text-xs font-semibold text-slate-900">
                          {record.primaryCategory}
                        </div>
                        <div className="text-xs text-slate-500 font-mono tabular-nums">
                          {record.defectCounts.total} total defect{record.defectCounts.total === 1 ? '' : 's'}
                        </div>
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <span className={`inline-flex items-center gap-1.5 text-xs font-semibold ${gradeStyle}`}>
                          <GradeIcon className="w-3.5 h-3.5 shrink-0" />
                          {record.assessment.grade} · {record.assessment.score}/100
                        </span>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          {record.assessment.status}
                        </div>
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => onOpenInspection(record.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-[#0F2D52] bg-slate-100 hover:bg-slate-200 rounded transition-colors cursor-pointer"
                          >
                            Open Result
                            <ArrowUpRight className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={isGeneratingPdf}
                            onClick={() => onDownloadPdf(record)}
                            aria-label={`Download PDF report for ${record.id}`}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-700 border border-slate-200 hover:bg-slate-100 rounded transition-colors cursor-pointer"
                          >
                            <FileDown className="w-3.5 h-3.5" />
                            PDF
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
