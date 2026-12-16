import { CheckCircle2, AlertTriangle, XCircle, FileDown, GitCompareArrows } from 'lucide-react';
import type { InspectionRecord } from '../types/inspection';

interface QualityAssessmentPanelProps {
  record: InspectionRecord;
  onDownloadPdf: (record: InspectionRecord) => void;
  onTrackProgression?: (cellId: string) => void;
  isGeneratingPdf?: boolean;
}

export function QualityAssessmentPanel({
  record,
  onDownloadPdf,
  onTrackProgression,
  isGeneratingPdf = false,
}: QualityAssessmentPanelProps) {
  const { assessment, defectCounts } = record;

  const statusTone =
    assessment.grade === 'Grade A'
      ? {
          text: 'text-emerald-700',
          surface: 'bg-emerald-50 border-emerald-200',
          bar: 'bg-emerald-600',
          icon: <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0" />,
        }
      : assessment.grade === 'Grade B'
      ? {
          text: 'text-amber-700',
          surface: 'bg-amber-50 border-amber-200',
          bar: 'bg-amber-600',
          icon: <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0" />,
        }
      : {
          text: 'text-red-700',
          surface: 'bg-red-50 border-red-200',
          bar: 'bg-red-600',
          icon: <XCircle className="w-5 h-5 text-red-700 shrink-0" />,
        };

  return (
    <div className="bg-white border border-slate-200 rounded-lg p-6 flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b border-slate-200">
        <div className="flex flex-col gap-1">
          <span className="text-xs font-medium text-slate-500">
            Rule-Based Quality Assessment
          </span>
          <div className="flex items-center gap-2.5">
            {statusTone.icon}
            <h3 className={`text-xl font-bold tracking-tight ${statusTone.text}`}>
              {assessment.grade} · {assessment.status}
            </h3>
          </div>
          <p className="text-sm text-slate-600 max-w-2xl mt-1">
            {assessment.summary}
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          {onTrackProgression && (
            <button
              type="button"
              onClick={() => onTrackProgression(record.cellId)}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-[#0F2D52] bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <GitCompareArrows className="w-4 h-4" />
              Track Progression
            </button>
          )}
          <button
            type="button"
            disabled={isGeneratingPdf}
            onClick={() => onDownloadPdf(record)}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#0F2D52] hover:bg-[#163A6B] disabled:opacity-60 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FileDown className="w-4 h-4" />
            {isGeneratingPdf ? 'Generating PDF...' : 'Download PDF Report'}
          </button>
        </div>
      </div>

      {/* Visual Assessment Score & Defect Count Strip */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
        <div className="lg:col-span-5 flex flex-col gap-2.5">
          <div className="flex items-baseline justify-between">
            <span className="text-xs font-medium text-slate-500">Quality Score</span>
            <div className="font-mono tabular-nums">
              <span className="text-2xl font-bold text-slate-900">{assessment.score}</span>
              <span className="text-xs text-slate-500 ml-1">/ 100</span>
            </div>
          </div>

          <div className="relative h-3 w-full bg-slate-100 rounded-sm overflow-hidden border border-slate-200">
            <div
              className={`h-full transition-[width] duration-300 ${statusTone.bar}`}
              style={{ width: `${assessment.score}%` }}
            />
            <div
              className="absolute top-0 bottom-0 w-px bg-slate-400"
              style={{ left: '60%' }}
              title="Grade B Threshold (60)"
            />
            <div
              className="absolute top-0 bottom-0 w-px bg-slate-400"
              style={{ left: '85%' }}
              title="Grade A Threshold (85)"
            />
          </div>

          <div className="flex justify-between text-[11px] font-mono tabular-nums text-slate-500">
            <span>0 Critical</span>
            <span>60 Grade B</span>
            <span>85 Grade A</span>
            <span>100</span>
          </div>
        </div>

        <div className="lg:col-span-7 grid grid-cols-2 sm:grid-cols-5 gap-4 pt-2 lg:pt-0 lg:pl-6 lg:border-l lg:border-slate-200">
          <div>
            <div className="text-xs text-slate-500">Microcracks</div>
            <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">
              {defectCounts.microcracks}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500">Inactive Regions</div>
            <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">
              {defectCounts.inactiveRegions}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500">Broken Cells</div>
            <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">
              {defectCounts.brokenCells}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500">Finger Breaks</div>
            <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">
              {defectCounts.fingerInterruptions}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500">Est. Power Loss</div>
            <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">
              {assessment.estimatedPowerLossPercent}%
            </div>
          </div>
        </div>
      </div>

      {/* Deterministic Grading Rules Matrix */}
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <h4 className="text-sm font-semibold text-slate-900">
            Quality Grading Criteria Evaluation
          </h4>
          <span className="text-xs text-slate-500">
            {assessment.ruleChecks.filter((r) => r.passed).length} of {assessment.ruleChecks.length} rules passed
          </span>
        </div>

        <div className="overflow-x-auto border border-slate-200 rounded-md">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <th className="py-2.5 px-3">Assessment Rule</th>
                <th className="py-2.5 px-3">Required Threshold</th>
                <th className="py-2.5 px-3">Observed Value</th>
                <th className="py-2.5 px-3 text-right">Result</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-sm">
              {assessment.ruleChecks.map((rule) => (
                <tr key={rule.id} className="hover:bg-slate-50/70">
                  <td className="py-2.5 px-3 font-medium text-slate-800">{rule.label}</td>
                  <td className="py-2.5 px-3 font-mono text-xs tabular-nums text-slate-600">
                    {rule.threshold}
                  </td>
                  <td className="py-2.5 px-3 font-mono text-xs tabular-nums text-slate-900">
                    {rule.observed}
                  </td>
                  <td className="py-2.5 px-3 text-right">
                    <span
                      className={`inline-flex items-center gap-1 text-xs font-semibold ${
                        rule.passed ? 'text-emerald-700' : 'text-red-700'
                      }`}
                    >
                      {rule.passed ? (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Pass
                        </>
                      ) : (
                        <>
                          <XCircle className="w-3.5 h-3.5" />
                          Fail
                        </>
                      )}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Recommended Engineering Action */}
      <div className={`border rounded-md p-3.5 text-sm ${statusTone.surface}`}>
        <span className={`font-semibold ${statusTone.text}`}>Recommended Action: </span>
        <span className="text-slate-800">{assessment.recommendation}</span>
      </div>
    </div>
  );
}
