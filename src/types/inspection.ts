export type DefectCategory =
  | 'Microcrack'
  | 'Inactive Region'
  | 'Broken Cell'
  | 'Finger Interruption'
  | 'Healthy';

export type DetectedDefectCategory = Exclude<DefectCategory, 'Healthy'>;

export type QualityGrade = 'Grade A' | 'Grade B' | 'Grade C';

export type QualityStatus = 'Healthy' | 'Minor Defect' | 'Critical Defect';

export type DefectSeverity = 'Low' | 'Moderate' | 'Critical';

export interface BoundingBox {
  /** Normalized percentage coordinates (0-100) relative to image width/height */
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DetectedDefect {
  id: string;
  category: DetectedDefectCategory;
  confidence: number; // 0 to 1
  severity: DefectSeverity;
  areaPercent: number;
  bbox: BoundingBox;
  description: string;
}

export interface AssessmentRuleCheck {
  id: string;
  label: string;
  threshold: string;
  observed: string;
  passed: boolean;
}

export interface QualityAssessment {
  grade: QualityGrade;
  status: QualityStatus;
  score: number; // 0 - 100
  estimatedPowerLossPercent: number;
  summary: string;
  recommendation: string;
  ruleChecks: AssessmentRuleCheck[];
}

export interface DefectCounts {
  microcracks: number;
  inactiveRegions: number;
  brokenCells: number;
  fingerInterruptions: number;
  total: number;
}

export interface InspectionRecord {
  id: string;
  cellId: string;
  moduleRef: string;
  timestamp: string; // ISO string
  dateLabel: string; // YYYY-MM-DD HH:mm
  imageUrl: string;
  originalCameraUrl?: string;
  imageName: string;
  analysisSource:
    | 'Gemini Vision EL Analyzer'
    | 'Gemini Vision Analyzer (Camera -> EL)'
    | 'Simulated Demo Model (PV-Vision Stub)'
    | 'Pretrained PV-Vision API';
  isSampleRecord: boolean;
  operatorNote: string;
  defects: DetectedDefect[];
  primaryCategory: DefectCategory;
  defectCounts: DefectCounts;
  assessment: QualityAssessment;
}

export type ProgressionStatus = 'Increased' | 'Decreased' | 'Unchanged';

export interface ProgressionComparison {
  cellId: string;
  moduleRef: string;
  previous: InspectionRecord;
  current: InspectionRecord;
  status: ProgressionStatus;
  defectCountDelta: number;
  scoreDelta: number;
  inactiveAreaDelta: number;
  summary: string;
}

export interface SampleElPreset {
  id: string;
  label: string;
  description: string;
  imageUrl: string;
  imageName: string;
  presetType: 'healthy' | 'microcracks' | 'inactive' | 'broken';
}
