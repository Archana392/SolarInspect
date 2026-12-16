import { useEffect, useMemo, useState } from 'react';
import {
  LayoutDashboard,
  Upload,
  GitCompareArrows,
  History,
  FileText,
  Menu,
  X,
  ArrowLeft,
  Sun,
} from 'lucide-react';
import { fetchInspections } from './services/inspectionApi';
import { compareInspections } from './services/qualityEngine';
import { generateInspectionPdfReport } from './services/pdfReportService';
import type { InspectionRecord } from './types/inspection';
import { DashboardView } from './components/DashboardView';
import { UploadInspectionView } from './components/UploadInspectionView';
import { ProgressionTrackingView } from './components/ProgressionTrackingView';
import { InspectionHistoryView } from './components/InspectionHistoryView';
import { ReportsView } from './components/ReportsView';
import { ElImageAnnotator } from './components/ElImageAnnotator';
import { QualityAssessmentPanel } from './components/QualityAssessmentPanel';

type ActiveModule =
  | 'dashboard'
  | 'upload'
  | 'progression'
  | 'history'
  | 'reports'
  | 'detail';

const NAV_ITEMS: Array<{
  id: Exclude<ActiveModule, 'detail'>;
  label: string;
  icon: typeof LayoutDashboard;
}> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'upload', label: 'Upload & Analyse', icon: Upload },
  { id: 'progression', label: 'Defect Progression', icon: GitCompareArrows },
  { id: 'history', label: 'Inspection History', icon: History },
  { id: 'reports', label: 'PDF Reports', icon: FileText },
];

export default function App() {
  const [inspections, setInspections] = useState<InspectionRecord[]>([]);
  const [isLoadingInspections, setIsLoadingInspections] = useState(true);
  const [dbError, setDbError] = useState<string | null>(null);
  const [activeModule, setActiveModule] = useState<ActiveModule>('dashboard');
  const [previousModule, setPreviousModule] = useState<ActiveModule>('dashboard');
  const [activeUploadResult, setActiveUploadResult] = useState<InspectionRecord | null>(null);
  const [detailInspectionId, setDetailInspectionId] = useState<string | null>(null);
  const [progressionCellId, setProgressionCellId] = useState<string | null>(null);
  const [selectedDefectId, setSelectedDefectId] = useState<string | null>(null);
  const [isMobileNavOpen, setIsMobileNavOpen] = useState(false);
  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const records = await fetchInspections();
        if (!cancelled) {
          setInspections(records);
          setDbError(null);
        }
      } catch (err) {
        if (!cancelled) {
          setDbError(
            err instanceof Error
              ? err.message
              : 'Unable to load inspection records from database.'
          );
        }
      } finally {
        if (!cancelled) {
          setIsLoadingInspections(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const existingCellIds = useMemo(() => {
    return Array.from(new Set(inspections.map((i) => i.cellId))).sort();
  }, [inspections]);

  const detailRecord = useMemo(
    () => inspections.find((r) => r.id === detailInspectionId) || null,
    [inspections, detailInspectionId]
  );

  const handleOpenInspectionDetail = (inspectionId: string) => {
    setPreviousModule(activeModule === 'detail' ? 'history' : activeModule);
    setDetailInspectionId(inspectionId);
    setSelectedDefectId(null);
    setActiveModule('detail');
  };

  const handleClearActiveUploadResult = () => {
    setActiveUploadResult(null);
  };

  const handleAnalysisComplete = (newRecord: InspectionRecord) => {
    setActiveUploadResult(newRecord);
    setInspections((prev) => [newRecord, ...prev.filter((r) => r.id !== newRecord.id)]);
    setDbError(null);
  };

  const handleTrackProgression = (cellId: string) => {
    setProgressionCellId(cellId);
    setActiveModule('progression');
  };

  const handleDownloadPdf = async (
    record: InspectionRecord,
    withProgression = true
  ) => {
    setIsGeneratingPdf(true);
    try {
      let progression = null;
      if (withProgression) {
        const sameCell = inspections
          .filter((r) => r.cellId === record.cellId)
          .sort((a, b) => a.timestamp.localeCompare(b.timestamp));
        const idx = sameCell.findIndex((r) => r.id === record.id);
        if (idx > 0) {
          progression = compareInspections(sameCell[idx - 1], record);
        }
      }
      await generateInspectionPdfReport(record, progression);
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  const currentBreadcrumb = useMemo(() => {
    switch (activeModule) {
      case 'dashboard':
        return 'Dashboard';
      case 'upload':
        return 'Upload & Analyse';
      case 'progression':
        return 'Defect Progression Tracking';
      case 'history':
        return 'Inspection History';
      case 'reports':
        return 'PDF Report Generation';
      case 'detail':
        return detailRecord ? `Inspection ${detailRecord.id}` : 'Inspection Detail';
    }
  }, [activeModule, detailRecord]);

  const navigateTo = (module: Exclude<ActiveModule, 'detail'>) => {
    setActiveModule(module);
    setIsMobileNavOpen(false);
  };

  return (
    <div className="min-h-screen flex bg-[#F4F6F9] text-slate-900">
      {/* Mobile Sidebar Backdrop */}
      {isMobileNavOpen && (
        <div
          className="fixed inset-0 bg-slate-900/50 z-40 lg:hidden"
          onClick={() => setIsMobileNavOpen(false)}
        />
      )}

      {/* Sidebar Navigation */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-[260px] bg-[#0B1E36] text-slate-100 flex flex-col justify-between transition-transform duration-200 lg:static lg:translate-x-0 shrink-0 ${
          isMobileNavOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex flex-col">
          {/* Brand Header */}
          <div className="h-16 px-5 flex items-center justify-between border-b border-white/10">
            <button
              type="button"
              onClick={() => navigateTo('dashboard')}
              className="flex items-center gap-2.5 text-left cursor-pointer"
            >
              <div className="w-8 h-8 rounded-md bg-emerald-600 flex items-center justify-center text-white shrink-0">
                <Sun className="w-4 h-4" />
              </div>
              <div className="leading-tight">
                <div className="text-base font-bold tracking-tight text-white">
                  SolarInspect
                </div>
                <div className="text-[11px] text-slate-300">
                  EL Quality System
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setIsMobileNavOpen(false)}
              aria-label="Close navigation menu"
              className="lg:hidden p-1.5 text-slate-300 hover:text-white cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Primary Navigation Links */}
          <nav className="p-3 flex flex-col gap-1" aria-label="Main Navigation">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activeModule === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigateTo(item.id)}
                  className={`w-full flex items-center gap-3 px-3.5 py-2.5 text-sm font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    isActive
                      ? 'bg-emerald-700 text-white'
                      : 'text-slate-300 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        {/* Prototype Scope Disclosure */}
        <div className="p-4 border-t border-white/10 text-xs text-slate-300 leading-relaxed">
          <div className="font-semibold text-white mb-1">
            Backend Connected
          </div>
          <p className="text-slate-400">
            Uploaded EL &amp; solar cell images analyzed on server · Session history active.
          </p>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Workspace Bar */}
        <header className="h-16 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setIsMobileNavOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 -ml-2 text-slate-600 hover:text-slate-900 rounded-md cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>

            <div className="flex items-center gap-2 text-sm truncate">
              <span className="text-slate-500 font-medium whitespace-nowrap">
                SolarInspect
              </span>
              <span className="text-slate-400">/</span>
              <span className="font-semibold text-slate-900 truncate">
                {currentBreadcrumb}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {activeModule !== 'upload' && (
              <button
                type="button"
                onClick={() => navigateTo('upload')}
                className="px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                New EL Inspection
              </button>
            )}
          </div>
        </header>

        {/* Active Module Viewport */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {dbError && (
            <div className="mb-4 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800">
              Database connection notice: {dbError}
            </div>
          )}

          {isLoadingInspections ? (
            <div className="bg-white border border-slate-200 rounded-lg p-8 text-sm text-slate-600">
              Loading inspection records from database...
            </div>
          ) : (
            <>
              {activeModule === 'dashboard' && (
                <DashboardView
                  inspections={inspections}
                  onOpenInspection={handleOpenInspectionDetail}
                  onStartNewInspection={() => navigateTo('upload')}
                  onNavigateHistory={() => navigateTo('history')}
                />
              )}

          {activeModule === 'upload' && (
            <UploadInspectionView
              existingCellIds={existingCellIds}
              activeInspection={activeUploadResult}
              onAnalysisStart={handleClearActiveUploadResult}
              onAnalysisComplete={handleAnalysisComplete}
              onDownloadPdf={(r) => handleDownloadPdf(r, true)}
              onTrackProgression={handleTrackProgression}
              isGeneratingPdf={isGeneratingPdf}
            />
          )}

          {activeModule === 'progression' && (
            <ProgressionTrackingView
              inspections={inspections}
              initialCellId={progressionCellId}
              onStartNewForCell={() => navigateTo('upload')}
              onDownloadPdf={handleDownloadPdf}
              isGeneratingPdf={isGeneratingPdf}
            />
          )}

          {activeModule === 'history' && (
            <InspectionHistoryView
              inspections={inspections}
              onOpenInspection={handleOpenInspectionDetail}
              onDownloadPdf={(r) => handleDownloadPdf(r, true)}
              isGeneratingPdf={isGeneratingPdf}
            />
          )}

          {activeModule === 'reports' && (
            <ReportsView
              inspections={inspections}
              onDownloadPdf={handleDownloadPdf}
              isGeneratingPdf={isGeneratingPdf}
            />
          )}

          {activeModule === 'detail' && detailRecord && (
            <div className="flex flex-col gap-6">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setActiveModule(previousModule)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    Back
                  </button>
                  <div>
                    <div className="flex items-center gap-2">
                      <h1 className="text-xl font-bold text-slate-900 font-mono">
                        {detailRecord.id}
                      </h1>
                      {detailRecord.isSampleRecord && (
                        <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold bg-amber-100 text-amber-800 border border-amber-200">
                          DEMO / SAMPLE
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-500 font-mono">
                      {detailRecord.cellId} · {detailRecord.moduleRef} · {detailRecord.dateLabel}
                    </p>
                  </div>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-lg p-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                <div className="lg:col-span-5">
                  <ElImageAnnotator
                    imageUrl={detailRecord.imageUrl}
                    originalCameraUrl={detailRecord.originalCameraUrl}
                    imageName={detailRecord.imageName}
                    defects={detailRecord.defects}
                    selectedDefectId={selectedDefectId}
                    onSelectDefect={setSelectedDefectId}
                  />
                </div>
                <div className="lg:col-span-7 flex flex-col gap-4">
                  <div>
                    <h2 className="text-base font-semibold text-slate-900">
                      Detected Defect Regions ({detailRecord.defects.length})
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {detailRecord.analysisSource} · Operator note: {detailRecord.operatorNote}
                    </p>
                  </div>

                  {detailRecord.defects.length === 0 ? (
                    <div className="border border-emerald-200 bg-emerald-50 rounded-md p-5 text-sm text-emerald-900">
                      No defects detected in this EL inspection capture.
                    </div>
                  ) : (
                    <div className="overflow-x-auto border border-slate-200 rounded-md">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                            <th className="py-2.5 px-3">#</th>
                            <th className="py-2.5 px-3">Category</th>
                            <th className="py-2.5 px-3 text-right">Confidence</th>
                            <th className="py-2.5 px-3">Severity</th>
                            <th className="py-2.5 px-3 text-right">Area</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200 text-sm">
                          {detailRecord.defects.map((defect, index) => (
                            <tr
                              key={defect.id}
                              onClick={() =>
                                setSelectedDefectId(
                                  selectedDefectId === defect.id ? null : defect.id
                                )
                              }
                              className={`cursor-pointer ${
                                selectedDefectId === defect.id
                                  ? 'bg-slate-100'
                                  : 'hover:bg-slate-50'
                              }`}
                            >
                              <td className="py-2.5 px-3 font-mono text-xs text-slate-500">
                                #{index + 1}
                              </td>
                              <td className="py-2.5 px-3">
                                <div className="text-xs font-semibold text-slate-900">
                                  {defect.category}
                                </div>
                                <div className="text-xs text-slate-500">
                                  {defect.description}
                                </div>
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono text-xs font-semibold tabular-nums">
                                {Math.round(defect.confidence * 100)}%
                              </td>
                              <td className="py-2.5 px-3 text-xs font-semibold">
                                {defect.severity}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono text-xs tabular-nums">
                                {defect.areaPercent.toFixed(1)}%
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>

              <QualityAssessmentPanel
                record={detailRecord}
                onDownloadPdf={(r) => handleDownloadPdf(r, true)}
                onTrackProgression={handleTrackProgression}
                isGeneratingPdf={isGeneratingPdf}
              />
            </div>
          )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
