import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent, DragEvent } from 'react';
import {
  Upload,
  ScanSearch,
  RotateCcw,
  Info,
  CheckCircle2,
  Loader2,
  Image as ImageIcon,
  Camera,
  SwitchCamera,
  Download,
  X,
} from 'lucide-react';
import { SAMPLE_EL_PRESETS } from '../data/sampleInspections';
import { runInspectionAnalysis } from '../services/inspectionApi';
import { convertImageDataUrlToElPhoto } from '../utils/elConverter';
import type { InspectionRecord, SampleElPreset } from '../types/inspection';
import { ElImageAnnotator } from './ElImageAnnotator';
import { QualityAssessmentPanel } from './QualityAssessmentPanel';

interface UploadInspectionViewProps {
  existingCellIds: string[];
  activeInspection: InspectionRecord | null;
  onAnalysisStart?: () => void;
  onAnalysisComplete: (record: InspectionRecord) => void;
  onDownloadPdf: (record: InspectionRecord) => void;
  onTrackProgression: (cellId: string) => void;
  isGeneratingPdf?: boolean;
}

const ACCEPTED_MIME_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/bmp'];

export function UploadInspectionView({
  existingCellIds,
  activeInspection,
  onAnalysisStart,
  onAnalysisComplete,
  onDownloadPdf,
  onTrackProgression,
  isGeneratingPdf = false,
}: UploadInspectionViewProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [inputMode, setInputMode] = useState<'upload' | 'camera'>('upload');
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [originalCameraUrl, setOriginalCameraUrl] = useState<string | null>(null);
  const [showRawCameraPreview, setShowRawCameraPreview] = useState(false);
  const [fileName, setFileName] = useState<string>('');
  const [selectedPreset, setSelectedPreset] = useState<SampleElPreset['presetType'] | undefined>(
    undefined
  );
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const [isCameraActive, setIsCameraActive] = useState(false);
  const [isStartingCamera, setIsStartingCamera] = useState(false);
  const [isConvertingEl, setIsConvertingEl] = useState(false);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');

  const [cellIdMode, setCellIdMode] = useState<'existing' | 'custom'>(() =>
    existingCellIds.length > 0 ? 'existing' : 'custom'
  );
  const [selectedExistingCellId, setSelectedExistingCellId] = useState<string>(
    () => existingCellIds[0] || ''
  );
  const [customCellId, setCustomCellId] = useState<string>('CELL-M220');
  const [moduleRef, setModuleRef] = useState<string>('MOD-A2-S01');
  const [operatorNote, setOperatorNote] = useState<string>('');

  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [selectedDefectId, setSelectedDefectId] = useState<string | null>(null);

  const [analysisError, setAnalysisError] = useState<string | null>(null);

  const stopCameraStream = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setIsCameraActive(false);
    setIsStartingCamera(false);
  };

  useEffect(() => {
    if (existingCellIds.length === 0) {
      if (selectedExistingCellId !== '') {
        setSelectedExistingCellId('');
      }
      return;
    }
    if (!existingCellIds.includes(selectedExistingCellId)) {
      setSelectedExistingCellId(existingCellIds[0]);
    }
  }, [existingCellIds, selectedExistingCellId]);

  useEffect(() => {
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (isCameraActive && videoRef.current && streamRef.current) {
      videoRef.current.srcObject = streamRef.current;
      videoRef.current.play().catch(() => {
        // Auto-play handled by browser once metadata loads
      });
    }
  }, [isCameraActive]);

  const startCamera = async (targetFacing: 'environment' | 'user' = facingMode) => {
    setUploadError(null);
    setAnalysisError(null);

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setUploadError(
        'Live camera capture is not supported in this browser or context. Please use image upload instead.'
      );
      return;
    }

    stopCameraStream();
    setIsStartingCamera(true);
    setInputMode('camera');

    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: targetFacing },
            width: { ideal: 1280 },
            height: { ideal: 960 },
          },
          audio: false,
        });
      } catch {
        // Fallback to any available video camera if facingMode constraint fails
        stream = await navigator.mediaDevices.getUserMedia({
          video: true,
          audio: false,
        });
      }

      streamRef.current = stream;
      setIsCameraActive(true);
    } catch (err) {
      const msg =
        err instanceof Error && err.name === 'NotAllowedError'
          ? 'Camera permission was denied. Please allow camera access in your browser site settings and try again.'
          : err instanceof Error && err.name === 'NotFoundError'
          ? 'No camera device was detected on this machine.'
          : 'Unable to access the camera. Please verify camera permissions or upload an image file.';
      setUploadError(msg);
      stopCameraStream();
    } finally {
      setIsStartingCamera(false);
    }
  };

  const handleToggleFacingMode = () => {
    const next = facingMode === 'environment' ? 'user' : 'environment';
    setFacingMode(next);
    if (isCameraActive) {
      void startCamera(next);
    }
  };

  const handleCapturePhoto = async () => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0 || video.videoHeight === 0) {
      setUploadError('Camera feed is still initializing. Please wait a moment and try again.');
      return;
    }

    setIsConvertingEl(true);
    setUploadError(null);
    setAnalysisError(null);

    try {
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('Could not capture frame from camera video.');
      }

      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const rawCameraDataUrl = canvas.toDataURL('image/jpeg', 0.94);

      stopCameraStream();

      const elPhotoDataUrl = await convertImageDataUrlToElPhoto(rawCameraDataUrl);
      const stamp = new Date()
        .toISOString()
        .replace(/[-:T]/g, '')
        .slice(0, 14);

      setPreviewUrl(elPhotoDataUrl);
      setOriginalCameraUrl(rawCameraDataUrl);
      setShowRawCameraPreview(false);
      setFileName(`solar_capture_el_${stamp}.jpg`);
      setSelectedPreset(undefined);
    } catch (err) {
      setUploadError(
        err instanceof Error
          ? err.message
          : 'Failed to convert captured photo into EL image.'
      );
    } finally {
      setIsConvertingEl(false);
    }
  };

  const handleFile = (file: File) => {
    stopCameraStream();
    setInputMode('upload');
    setUploadError(null);
    setAnalysisError(null);
    const ext = file.name.toLowerCase();
    const validType =
      ACCEPTED_MIME_TYPES.includes(file.type) ||
      ext.endsWith('.jpg') ||
      ext.endsWith('.jpeg') ||
      ext.endsWith('.png') ||
      ext.endsWith('.webp') ||
      ext.endsWith('.bmp');

    if (!validType) {
      setUploadError('Unsupported file format. Please upload a JPG, JPEG, PNG, WEBP, or BMP image.');
      return;
    }

    if (file.size > 15 * 1024 * 1024) {
      setUploadError('Image exceeds the 15 MB upload limit. Please select a smaller file.');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setPreviewUrl(reader.result);
        setOriginalCameraUrl(null);
        setShowRawCameraPreview(false);
        setFileName(file.name);
        setSelectedPreset(undefined);
      }
    };
    reader.onerror = () => {
      setUploadError('Failed to read the selected image file.');
    };
    reader.readAsDataURL(file);
  };

  const handleInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) handleFile(file);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) handleFile(file);
  };

  const handleSelectPreset = (preset: SampleElPreset) => {
    stopCameraStream();
    onAnalysisStart?.();
    setInputMode('upload');
    setUploadError(null);
    setAnalysisError(null);
    setPreviewUrl(preset.imageUrl);
    setOriginalCameraUrl(null);
    setShowRawCameraPreview(false);
    setFileName(preset.imageName);
    setSelectedPreset(preset.presetType);
  };

  const handleResetUpload = () => {
    onAnalysisStart?.();
    setPreviewUrl(null);
    setOriginalCameraUrl(null);
    setShowRawCameraPreview(false);
    setFileName('');
    setSelectedPreset(undefined);
    setUploadError(null);
    setAnalysisError(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (inputMode === 'camera') {
      void startCamera(facingMode);
    }
  };

  const handleDownloadElPhoto = () => {
    if (!previewUrl) return;
    const link = document.createElement('a');
    link.href = previewUrl;
    link.download = fileName || 'solar_capture_el.jpg';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleAnalyseImage = async () => {
    if (!previewUrl) return;
    onAnalysisStart?.();
    setAnalysisError(null);
    setSelectedDefectId(null);
    const resolvedExistingCellId = existingCellIds.includes(selectedExistingCellId)
      ? selectedExistingCellId
      : existingCellIds[0] || '';
    const targetCellId =
      cellIdMode === 'existing' ? resolvedExistingCellId : customCellId.trim();
    if (!targetCellId) {
      setAnalysisError('Please select an existing Cell ID or switch to New Cell ID.');
      return;
    }
    setIsAnalyzing(true);
    try {
      const result = await runInspectionAnalysis({
        imageUrl: previewUrl,
        originalCameraUrl: originalCameraUrl || undefined,
        imageName: fileName || 'uploaded_el_cell.png',
        cellId: targetCellId,
        moduleRef,
        operatorNote,
        presetType: selectedPreset,
      });
      onAnalysisComplete(result);
    } catch (err) {
      setAnalysisError(
        err instanceof Error
          ? err.message
          : 'Failed to analyze the uploaded image. Please try again.'
      );
    } finally {
      setIsAnalyzing(false);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      {/* Page Title */}
      <div>
        <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
          EL Image Inspection & Defect Detection
        </h1>
        <p className="text-sm text-slate-600 mt-0.5">
          Upload an electroluminescence (EL) wafer image, preview before inspection, and review rule-based quality grading.
        </p>
      </div>

      {/* Backend Inspection Mode Notice */}
      <div className="bg-slate-100 border border-slate-300 rounded-lg px-4 py-3 flex items-start gap-3 text-xs text-slate-700">
        <Info className="w-4 h-4 text-[#0F2D52] shrink-0 mt-0.5" />
        <div>
          <span className="font-semibold text-slate-900">
            Backend Vision Analysis Active:
          </span>{' '}
          Images uploaded from your device are inspected by the Express backend AI analyzer to detect microcracks, inactive regions, broken cells, and finger interruptions. Built-in wafer presets use reference demo annotations.
        </div>
      </div>

      {/* Upload & Metadata Section */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Left: Dropzone / Live Camera & Preview */}
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg p-5 flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-slate-900">
              1. EL Image Capture &amp; Upload
            </h2>
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md">
              <button
                type="button"
                onClick={() => {
                  stopCameraStream();
                  setInputMode('upload');
                  setUploadError(null);
                }}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer ${
                  inputMode === 'upload'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Upload className="w-3.5 h-3.5" />
                Upload File
              </button>
              <button
                type="button"
                onClick={() => {
                  setPreviewUrl(null);
                  setOriginalCameraUrl(null);
                  setShowRawCameraPreview(false);
                  void startCamera(facingMode);
                }}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer ${
                  inputMode === 'camera'
                    ? 'bg-[#0F2D52] text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Camera className="w-3.5 h-3.5" />
                Camera to EL
              </button>
            </div>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept=".jpg,.jpeg,.png,.webp,.bmp,image/jpeg,image/png,image/webp,image/bmp"
            onChange={handleInputChange}
            className="hidden"
          />

          {isCameraActive || isStartingCamera ? (
            <div className="flex flex-col gap-3">
              <div className="relative w-full h-[280px] bg-[#0B1220] rounded-lg border border-slate-200 overflow-hidden flex items-center justify-center">
                {isStartingCamera ? (
                  <div className="flex flex-col items-center gap-2 text-slate-300 text-xs">
                    <Loader2 className="w-6 h-6 animate-spin text-emerald-400" />
                    <span>Starting camera feed...</span>
                  </div>
                ) : (
                  <>
                    <video
                      ref={videoRef}
                      autoPlay
                      playsInline
                      muted
                      className="w-full h-full object-contain"
                    />
                    <div className="pointer-events-none absolute inset-4 border border-dashed border-emerald-400/70 rounded-md flex items-end justify-center pb-2">
                      <span className="bg-slate-900/80 text-emerald-300 text-[11px] font-mono px-2 py-0.5 rounded">
                        Align solar panel or cell inside frame
                      </span>
                    </div>
                  </>
                )}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={isStartingCamera || isConvertingEl}
                    onClick={handleCapturePhoto}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 rounded-md transition-colors cursor-pointer"
                  >
                    {isConvertingEl ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        Converting to EL...
                      </>
                    ) : (
                      <>
                        <Camera className="w-3.5 h-3.5" />
                        Capture &amp; Convert to EL
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    disabled={isStartingCamera}
                    onClick={handleToggleFacingMode}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors cursor-pointer"
                  >
                    <SwitchCamera className="w-3.5 h-3.5" />
                    Flip Camera
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    stopCameraStream();
                    setInputMode('upload');
                  }}
                  className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                  Cancel
                </button>
              </div>
            </div>
          ) : !previewUrl ? (
            inputMode === 'camera' ? (
              <div className="border-2 border-dashed border-slate-300 rounded-lg p-8 flex flex-col items-center justify-center text-center gap-3 min-h-[260px] bg-slate-50/60">
                <div className="w-11 h-11 rounded-lg bg-white border border-slate-200 flex items-center justify-center text-[#0F2D52]">
                  <Camera className="w-5 h-5" />
                </div>
                <div>
                  <p className="text-sm font-semibold text-slate-900">
                    Capture Solar System with Camera
                  </p>
                  <p className="text-xs text-slate-500 mt-1 max-w-md">
                    Point your camera at a solar cell or module to capture a frame and automatically convert it into an EL-style inspection image.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void startCamera(facingMode)}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#0F2D52] hover:bg-[#163A6B] rounded-md transition-colors cursor-pointer"
                >
                  <Camera className="w-4 h-4" />
                  Open Camera
                </button>
              </div>
            ) : (
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={handleDrop}
                onClick={() => fileInputRef.current?.click()}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') fileInputRef.current?.click();
                }}
                className={`border-2 border-dashed rounded-lg p-8 flex flex-col items-center justify-center text-center gap-3 min-h-[260px] transition-colors cursor-pointer ${
                  isDragging
                    ? 'border-[#0F2D52] bg-slate-50'
                    : 'border-slate-300 hover:border-slate-400 bg-slate-50/50'
                }`}
              >
                <div className="w-11 h-11 rounded-lg bg-white border border-slate-200 flex items-center justify-center text-[#0F2D52]">
                  <Upload className="w-5 h-5" />
                </div>
                <div>
                  <p className="text-sm font-semibold text-slate-900">
                    Drop solar-cell EL image here or click to browse
                  </p>
                  <p className="text-xs text-slate-500 mt-1">
                    Supports JPG, PNG, WEBP, BMP — or switch to Camera to EL above
                  </p>
                </div>
              </div>
            )
          ) : (
            <div className="flex flex-col gap-3">
              <div className="relative w-full h-[280px] bg-[#0B1220] rounded-lg border border-slate-200 overflow-hidden flex items-center justify-center">
                <img
                  src={
                    showRawCameraPreview && originalCameraUrl
                      ? originalCameraUrl
                      : previewUrl
                  }
                  alt={`Preview of ${fileName}`}
                  referrerPolicy="no-referrer"
                  className="max-h-full max-w-full object-contain"
                />
                {originalCameraUrl && (
                  <span className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded bg-slate-900/85 border border-white/15 text-[11px] font-mono text-emerald-300">
                    {showRawCameraPreview ? 'Original Camera RGB' : 'Converted EL Photo'}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 text-slate-700 font-mono truncate max-w-[260px]">
                  <ImageIcon className="w-4 h-4 text-slate-400 shrink-0" />
                  <span className="truncate">{fileName}</span>
                  <span className="text-slate-400">·</span>
                  <span className="text-emerald-700 font-sans font-semibold whitespace-nowrap">
                    {selectedPreset
                      ? 'Sample Preset'
                      : originalCameraUrl
                      ? 'EL Photo Ready'
                      : 'Ready for Analysis'}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {originalCameraUrl && (
                    <>
                      <button
                        type="button"
                        onClick={() => setShowRawCameraPreview((v) => !v)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded cursor-pointer"
                      >
                        <Camera className="w-3.5 h-3.5" />
                        {showRawCameraPreview ? 'View EL Photo' : 'View Camera RGB'}
                      </button>
                      <button
                        type="button"
                        onClick={handleDownloadElPhoto}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#0F2D52] bg-slate-100 hover:bg-slate-200 rounded cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Save EL Photo
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={handleResetUpload}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    {originalCameraUrl ? 'Retake Photo' : 'Replace Image'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {uploadError && (
            <p className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded px-3 py-2">
              {uploadError}
            </p>
          )}

          {/* Quick Demo Sample Selector */}
          <div className="pt-2 border-t border-slate-200 flex flex-col gap-2">
            <span className="text-xs font-medium text-slate-600">
              Or load a sample EL wafer image for demonstration:
            </span>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {SAMPLE_EL_PRESETS.map((preset) => {
                const isSelected = selectedPreset === preset.presetType && previewUrl === preset.imageUrl;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => handleSelectPreset(preset)}
                    className={`flex items-center gap-2 p-2 text-left rounded-md border text-xs transition-colors cursor-pointer ${
                      isSelected
                        ? 'border-[#0F2D52] bg-slate-100 font-semibold text-slate-900'
                        : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'
                    }`}
                  >
                    <img
                      src={preset.imageUrl}
                      alt={preset.label}
                      referrerPolicy="no-referrer"
                      className="w-8 h-8 rounded object-cover bg-slate-900 shrink-0"
                    />
                    <span className="line-clamp-2 leading-tight">{preset.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Right: Inspection Parameters & Analyse CTA */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between gap-5">
          <div className="flex flex-col gap-4">
            <h2 className="text-base font-semibold text-slate-900">
              2. Cell Metadata & Analysis Trigger
            </h2>

            <div className="flex flex-col gap-2">
              <label className="text-xs font-semibold text-slate-700">
                Cell Tracking Assignment
              </label>
              <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-md">
                <button
                  type="button"
                  onClick={() => setCellIdMode('existing')}
                  className={`py-1.5 px-3 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                    cellIdMode === 'existing'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Existing Cell ID
                </button>
                <button
                  type="button"
                  onClick={() => setCellIdMode('custom')}
                  className={`py-1.5 px-3 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                    cellIdMode === 'custom'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  New Cell ID
                </button>
              </div>
            </div>

            {cellIdMode === 'existing' ? (
              <div className="flex flex-col gap-1.5">
                <label htmlFor="existing-cell-select" className="text-xs font-medium text-slate-600">
                  Select Cell ID (appends to progression history)
                </label>
                <select
                  id="existing-cell-select"
                  value={
                    existingCellIds.includes(selectedExistingCellId)
                      ? selectedExistingCellId
                      : existingCellIds[0] || ''
                  }
                  onChange={(e) => setSelectedExistingCellId(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0F2D52]"
                >
                  {existingCellIds.map((id) => (
                    <option key={id} value={id}>
                      {id}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div className="flex flex-col gap-1.5">
                <label htmlFor="custom-cell-input" className="text-xs font-medium text-slate-600">
                  New Cell / Wafer Identifier
                </label>
                <input
                  id="custom-cell-input"
                  type="text"
                  value={customCellId}
                  onChange={(e) => setCustomCellId(e.target.value)}
                  placeholder="e.g. CELL-M220"
                  className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0F2D52]"
                />
              </div>
            )}

            <div className="flex flex-col gap-1.5">
              <label htmlFor="module-ref-input" className="text-xs font-medium text-slate-600">
                Module / String Reference
              </label>
              <input
                id="module-ref-input"
                type="text"
                value={moduleRef}
                onChange={(e) => setModuleRef(e.target.value)}
                placeholder="e.g. MOD-A2-S01"
                className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0F2D52]"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="operator-note-input" className="text-xs font-medium text-slate-600">
                Operator / Test Condition Note
              </label>
              <textarea
                id="operator-note-input"
                rows={2}
                value={operatorNote}
                onChange={(e) => setOperatorNote(e.target.value)}
                placeholder="e.g. Post-thermal cycling EL capture at 25°C..."
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0F2D52] resize-none"
              />
            </div>
          </div>

          {analysisError && (
            <div className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded px-3 py-2">
              {analysisError}
            </div>
          )}

          <button
            type="button"
            disabled={!previewUrl || isAnalyzing}
            onClick={handleAnalyseImage}
            className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 disabled:text-slate-500 rounded-md transition-colors cursor-pointer whitespace-nowrap"
          >
            {isAnalyzing ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                {selectedPreset ? 'Loading Sample Analysis...' : 'Inspecting Image for Defects...'}
              </>
            ) : (
              <>
                <ScanSearch className="w-4 h-4" />
                Analyse Image
              </>
            )}
          </button>
        </div>
      </div>

      {/* Defect Detection & Quality Assessment Results Section */}
      {activeInspection && (
        <div className="flex flex-col gap-6 pt-2">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-bold text-slate-900">
                  Inspection Results — <span className="font-mono">{activeInspection.id}</span>
                </h2>
                {activeInspection.isSampleRecord && (
                  <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold bg-amber-100 text-amber-800 border border-amber-200">
                    DEMO / SAMPLE
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 mt-0.5 font-mono">
                <span>Cell: {activeInspection.cellId}</span>
                <span>·</span>
                <span>Module: {activeInspection.moduleRef}</span>
                <span>·</span>
                <span>{activeInspection.dateLabel}</span>
                <span>·</span>
                <span className="text-[#0F2D52] font-sans font-medium">
                  {activeInspection.analysisSource}
                </span>
              </div>
            </div>
          </div>

          {/* Defect Detection Module */}
          <div className="bg-white border border-slate-200 rounded-lg p-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-5">
              <ElImageAnnotator
                imageUrl={activeInspection.imageUrl}
                originalCameraUrl={activeInspection.originalCameraUrl}
                imageName={activeInspection.imageName}
                defects={activeInspection.defects}
                selectedDefectId={selectedDefectId}
                onSelectDefect={setSelectedDefectId}
              />
            </div>

            <div className="lg:col-span-7 flex flex-col gap-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-base font-semibold text-slate-900">
                    Detected Defect Regions
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Click any row to highlight its bounding box on the EL scan
                  </p>
                </div>
                <span className="font-mono text-xs font-semibold text-slate-700 tabular-nums">
                  {activeInspection.defects.length} findings
                </span>
              </div>

              {activeInspection.defects.length === 0 ? (
                <div className="border border-emerald-200 bg-emerald-50 rounded-md p-6 flex items-center gap-3">
                  <CheckCircle2 className="w-6 h-6 text-emerald-700 shrink-0" />
                  <div>
                    <p className="text-sm font-semibold text-emerald-900">
                      No Photovoltaic Defects Detected
                    </p>
                    <p className="text-xs text-emerald-800 mt-0.5">
                      Inspection found uniform solar cell condition with no cracks, inactive regions, or finger interruptions.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="overflow-x-auto border border-slate-200 rounded-md">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                        <th className="py-2.5 px-3">#</th>
                        <th className="py-2.5 px-3">Defect Category</th>
                        <th className="py-2.5 px-3 text-right">Confidence</th>
                        <th className="py-2.5 px-3">Severity</th>
                        <th className="py-2.5 px-3 text-right">Area</th>
                        <th className="py-2.5 px-3">Region (x,y,w,h)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 text-sm">
                      {activeInspection.defects.map((defect, index) => {
                        const isSelected = selectedDefectId === defect.id;
                        return (
                          <tr
                            key={defect.id}
                            onClick={() =>
                              setSelectedDefectId(isSelected ? null : defect.id)
                            }
                            className={`cursor-pointer transition-colors ${
                              isSelected ? 'bg-slate-100' : 'hover:bg-slate-50'
                            }`}
                          >
                            <td className="py-2.5 px-3 font-mono text-xs text-slate-500">
                              #{index + 1}
                            </td>
                            <td className="py-2.5 px-3">
                              <div className="font-semibold text-slate-900 text-xs">
                                {defect.category}
                              </div>
                              <div className="text-xs text-slate-500 mt-0.5">
                                {defect.description}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono text-xs font-semibold tabular-nums text-slate-900">
                              {Math.round(defect.confidence * 100)}%
                            </td>
                            <td className="py-2.5 px-3 text-xs font-semibold">
                              <span
                                className={
                                  defect.severity === 'Critical'
                                    ? 'text-red-700'
                                    : defect.severity === 'Moderate'
                                    ? 'text-amber-700'
                                    : 'text-slate-700'
                                }
                              >
                                {defect.severity}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono text-xs tabular-nums text-slate-700">
                              {defect.areaPercent.toFixed(1)}%
                            </td>
                            <td className="py-2.5 px-3 font-mono text-xs tabular-nums text-slate-500 whitespace-nowrap">
                              [{defect.bbox.x}, {defect.bbox.y}, {defect.bbox.width},{' '}
                              {defect.bbox.height}]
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

          {/* Quality Assessment Module */}
          <QualityAssessmentPanel
            record={activeInspection}
            onDownloadPdf={onDownloadPdf}
            onTrackProgression={onTrackProgression}
            isGeneratingPdf={isGeneratingPdf}
          />
        </div>
      )}
    </div>
  );
}
