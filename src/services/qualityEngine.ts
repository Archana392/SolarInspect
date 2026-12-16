import type {
  AssessmentRuleCheck,
  DefectCategory,
  DefectCounts,
  DetectedDefect,
  InspectionRecord,
  ProgressionComparison,
  ProgressionStatus,
  QualityAssessment,
  QualityGrade,
  QualityStatus,
} from '../types/inspection';

export function computeDefectCounts(defects: DetectedDefect[]): DefectCounts {
  const counts: DefectCounts = {
    microcracks: 0,
    inactiveRegions: 0,
    brokenCells: 0,
    fingerInterruptions: 0,
    total: defects.length,
  };

  for (const defect of defects) {
    if (defect.category === 'Microcrack') counts.microcracks += 1;
    else if (defect.category === 'Inactive Region') counts.inactiveRegions += 1;
    else if (defect.category === 'Broken Cell') counts.brokenCells += 1;
    else if (defect.category === 'Finger Interruption') counts.fingerInterruptions += 1;
  }

  return counts;
}

export function resolvePrimaryCategory(defects: DetectedDefect[]): DefectCategory {
  if (defects.length === 0) return 'Healthy';
  if (defects.some((d) => d.category === 'Broken Cell')) return 'Broken Cell';
  if (defects.some((d) => d.category === 'Inactive Region')) return 'Inactive Region';
  if (defects.some((d) => d.category === 'Microcrack')) return 'Microcrack';
  return 'Finger Interruption';
}

/**
 * Rule-based Quality Assessment Engine
 * Evaluates detected defects against deterministic photovoltaic inspection thresholds:
 * - Rule 1: Zero structural fractures / broken cells
 * - Rule 2: Cumulative electrically inactive area <= 10% (Critical > 10%, Healthy < 2%)
 * - Rule 3: Microcrack count <= 2 (Healthy = 0, Monitor 1-2, Critical >= 3)
 * - Rule 4: Finger interruptions <= 2
 */
export function evaluateCellQuality(defects: DetectedDefect[]): QualityAssessment {
  const counts = computeDefectCounts(defects);
  const inactiveAreaTotal = Number(
    defects
      .filter((d) => d.category === 'Inactive Region' || d.category === 'Broken Cell')
      .reduce((sum, d) => sum + d.areaPercent, 0)
      .toFixed(1)
  );

  const ruleBrokenZero = counts.brokenCells === 0;
  const ruleInactiveThreshold = inactiveAreaTotal <= 10;
  const ruleMicrocrackLimit = counts.microcracks <= 2;
  const ruleFingerLimit = counts.fingerInterruptions <= 2;

  const ruleChecks: AssessmentRuleCheck[] = [
    {
      id: 'rule-broken',
      label: 'Structural Integrity (No Broken Cells)',
      threshold: '0 broken cells',
      observed: `${counts.brokenCells} detected`,
      passed: ruleBrokenZero,
    },
    {
      id: 'rule-inactive',
      label: 'Active Luminescence Area Threshold',
      threshold: '≤ 10.0% inactive area',
      observed: `${inactiveAreaTotal.toFixed(1)}% inactive`,
      passed: ruleInactiveThreshold,
    },
    {
      id: 'rule-microcrack',
      label: 'Microcrack Propagation Limit',
      threshold: '≤ 2 microcracks',
      observed: `${counts.microcracks} detected`,
      passed: ruleMicrocrackLimit,
    },
    {
      id: 'rule-finger',
      label: 'Grid Finger Continuity',
      threshold: '≤ 2 interruptions',
      observed: `${counts.fingerInterruptions} detected`,
      passed: ruleFingerLimit,
    },
  ];

  // Deterministic score deduction
  let penalty = 0;
  penalty += counts.brokenCells * 52;
  penalty += counts.inactiveRegions * 18 + Math.round(inactiveAreaTotal * 1.1);
  penalty += counts.microcracks * 12;
  penalty += counts.fingerInterruptions * 5;

  const score = Math.max(8, Math.min(100, 100 - penalty));
  const estimatedPowerLossPercent = Number(
    Math.min(
      65,
      counts.brokenCells * 24 +
        inactiveAreaTotal * 0.95 +
        counts.microcracks * 2.4 +
        counts.fingerInterruptions * 0.8
    ).toFixed(1)
  );

  let grade: QualityGrade;
  let status: QualityStatus;
  let summary: string;
  let recommendation: string;

  const hasCriticalRuleFailure =
    !ruleBrokenZero || !ruleInactiveThreshold || counts.microcracks >= 3 || score < 60;

  if (defects.length === 0) {
    grade = 'Grade A';
    status = 'Healthy';
    summary =
      'Uniform electroluminescence emission observed across the full wafer surface with intact busbars and grid fingers.';
    recommendation =
      'Approve cell for module lamination and standard production string assembly.';
  } else if (hasCriticalRuleFailure) {
    grade = 'Grade C';
    status = 'Critical Defect';
    summary = !ruleBrokenZero
      ? 'Critical structural fracture detected. Disconnected cell segments cause severe series resistance and hotspot risk.'
      : 'Critical defect density or excessive electrically inactive area exceeds acceptable photovoltaic quality thresholds.';
    recommendation =
      'Reject cell from assembly or schedule immediate replacement in string; do not deploy under field load.';
  } else {
    grade = 'Grade B';
    status = 'Minor Defect';
    summary =
      'Localized defect signatures identified within repair/monitoring tolerances. Cell retains functional luminescence output.';
    recommendation =
      'Flag Cell ID for longitudinal progression tracking and re-inspect after thermal or mechanical stress cycling.';
  }

  return {
    grade,
    status,
    score,
    estimatedPowerLossPercent,
    summary,
    recommendation,
    ruleChecks,
  };
}

export function compareInspections(
  previous: InspectionRecord,
  current: InspectionRecord
): ProgressionComparison {
  const defectCountDelta = current.defectCounts.total - previous.defectCounts.total;
  const scoreDelta = current.assessment.score - previous.assessment.score;

  const prevInactive = previous.defects
    .filter((d) => d.category === 'Inactive Region' || d.category === 'Broken Cell')
    .reduce((sum, d) => sum + d.areaPercent, 0);
  const currInactive = current.defects
    .filter((d) => d.category === 'Inactive Region' || d.category === 'Broken Cell')
    .reduce((sum, d) => sum + d.areaPercent, 0);
  const inactiveAreaDelta = Number((currInactive - prevInactive).toFixed(1));

  let status: ProgressionStatus;
  let summary: string;

  if (defectCountDelta > 0 || scoreDelta <= -5 || inactiveAreaDelta >= 2) {
    status = 'Increased';
    summary = `Defect severity has increased between ${previous.dateLabel.slice(0, 10)} and ${current.dateLabel.slice(0, 10)}. Total defects changed by ${defectCountDelta >= 0 ? `+${defectCountDelta}` : defectCountDelta} and quality score shifted by ${scoreDelta} points.`;
  } else if (defectCountDelta < 0 || scoreDelta >= 5 || inactiveAreaDelta <= -2) {
    status = 'Decreased';
    summary = `Defect count or severity decreased between ${previous.dateLabel.slice(0, 10)} and ${current.dateLabel.slice(0, 10)} (score improved by +${scoreDelta} points), consistent with cell remediation or replacement.`;
  } else {
    status = 'Unchanged';
    summary = `Defect profile remained stable between ${previous.dateLabel.slice(0, 10)} and ${current.dateLabel.slice(0, 10)} with no measurable expansion in defect count or score degradation.`;
  }

  return {
    cellId: current.cellId,
    moduleRef: current.moduleRef,
    previous,
    current,
    status,
    defectCountDelta,
    scoreDelta,
    inactiveAreaDelta,
    summary,
  };
}
