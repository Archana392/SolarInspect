import { useState } from 'react';
import { Eye, EyeOff, SlidersHorizontal, AlertTriangle, Camera } from 'lucide-react';
import type { DetectedDefect, DetectedDefectCategory } from '../types/inspection';

interface ElImageAnnotatorProps {
  imageUrl: string;
  originalCameraUrl?: string;
  imageName: string;
  defects: DetectedDefect[];
  selectedDefectId?: string | null;
  onSelectDefect?: (defectId: string | null) => void;
  compact?: boolean;
}

const CATEGORY_BORDER_COLORS: Record<DetectedDefectCategory, string> = {
  'Broken Cell': '#DC2626',
  'Inactive Region': '#EA580C',
  Microcrack: '#D97706',
  'Finger Interruption': '#2563EB',
};

export function ElImageAnnotator({
  imageUrl,
  originalCameraUrl,
  imageName,
  defects,
  selectedDefectId = null,
  onSelectDefect,
  compact = false,
}: ElImageAnnotatorProps) {
  const [showOverlays, setShowOverlays] = useState(true);
  const [enhanceContrast, setEnhanceContrast] = useState(false);
  const [showOriginalCamera, setShowOriginalCamera] = useState(false);
  const [imageError, setImageError] = useState(false);

  const displayedSrc =
    showOriginalCamera && originalCameraUrl ? originalCameraUrl : imageUrl;

  return (
    <div className="flex flex-col gap-3">
      {!compact && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs text-slate-500 font-mono truncate max-w-[220px]" title={imageName}>
            {imageName}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {originalCameraUrl && (
              <button
                type="button"
                onClick={() => setShowOriginalCamera((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  showOriginalCamera
                    ? 'bg-amber-700 text-white border-amber-700'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                <Camera className="w-3.5 h-3.5" />
                {showOriginalCamera ? 'Camera RGB' : 'EL Photo'}
              </button>
            )}
            <button
              type="button"
              onClick={() => setEnhanceContrast((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                enhanceContrast
                  ? 'bg-[#0F2D52] text-white border-[#0F2D52]'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              EL Contrast
            </button>
            <button
              type="button"
              onClick={() => setShowOverlays((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                showOverlays
                  ? 'bg-emerald-700 text-white border-emerald-700'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              {showOverlays ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
              {showOverlays ? 'Regions Visible' : 'Raw EL View'}
            </button>
          </div>
        </div>
      )}

      <div
        className={`w-full bg-[#0B1220] rounded-lg overflow-hidden border border-slate-200 select-none flex items-center justify-center ${
          compact ? 'aspect-square' : 'min-h-[260px] max-h-[420px] p-2'
        }`}
      >
        {imageError ? (
          <div className="w-full h-full flex flex-col items-center justify-center text-slate-400 p-6 text-center gap-2">
            <AlertTriangle className="w-8 h-8 text-amber-500" />
            <p className="text-sm font-medium text-slate-200">EL Image Preview Unavailable</p>
            <p className="text-xs text-slate-400 font-mono">{imageName}</p>
          </div>
        ) : (
          <div className="relative inline-block max-w-full max-h-full">
            <img
              src={displayedSrc}
              alt={`Electroluminescence scan ${imageName}`}
              referrerPolicy="no-referrer"
              onError={() => setImageError(true)}
              className={`block object-contain transition-[filter] duration-150 ${
                compact
                  ? 'max-w-full max-h-full w-auto h-auto'
                  : 'max-w-full max-h-[396px] w-auto h-auto'
              }`}
              style={
                enhanceContrast
                  ? { filter: 'contrast(1.38) brightness(1.08)' }
                  : undefined
              }
            />

            {showOverlays &&
              defects.map((defect, index) => {
                const color = CATEGORY_BORDER_COLORS[defect.category];
                const isSelected = selectedDefectId === defect.id;
                return (
                  <button
                    key={defect.id}
                    type="button"
                    onClick={() =>
                      onSelectDefect?.(isSelected ? null : defect.id)
                    }
                    aria-label={`${defect.category} region ${index + 1}, ${Math.round(
                      defect.confidence * 100
                    )}% confidence`}
                    style={{
                      left: `${defect.bbox.x}%`,
                      top: `${defect.bbox.y}%`,
                      width: `${defect.bbox.width}%`,
                      height: `${defect.bbox.height}%`,
                      borderColor: color,
                      backgroundColor: isSelected ? `${color}33` : `${color}14`,
                    }}
                    className={`absolute border-2 transition-transform duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-white ${
                      isSelected ? 'ring-2 ring-white z-20' : 'z-10 hover:z-20'
                    }`}
                  >
                    {!compact && (
                      <span
                        style={{ backgroundColor: color }}
                        className="absolute -top-5 left-0 px-1.5 py-0.5 text-[10px] font-mono font-semibold text-white whitespace-nowrap leading-none"
                      >
                        #{index + 1} {defect.category} · {Math.round(defect.confidence * 100)}%
                      </span>
                    )}
                  </button>
                );
              })}
          </div>
        )}
      </div>

      {!compact && defects.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
          <span>Overlay Legend:</span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 inline-block bg-[#DC2626]" />
            Broken Cell
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 inline-block bg-[#EA580C]" />
            Inactive Region
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 inline-block bg-[#D97706]" />
            Microcrack
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 inline-block bg-[#2563EB]" />
            Finger Interruption
          </span>
        </div>
      )}
    </div>
  );
}
