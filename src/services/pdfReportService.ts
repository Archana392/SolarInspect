import { jsPDF } from 'jspdf';
import type { InspectionRecord, ProgressionComparison } from '../types/inspection';

const DEFECT_COLORS: Record<string, string> = {
  'Broken Cell': '#DC2626',
  'Inactive Region': '#EA580C',
  Microcrack: '#D97706',
  'Finger Interruption': '#2563EB',
};

async function loadImageForCanvas(imageUrl: string): Promise<HTMLImageElement | null> {
  // Fetch remote HTTPS images (e.g. Vercel Blob) in CORS mode to avoid non-CORS <img> cache tainting
  let resolvedUrl = imageUrl;
  let objectUrl: string | null = null;
  if (/^https?:\/\//i.test(imageUrl)) {
    try {
      const resp = await fetch(imageUrl, { mode: 'cors' });
      if (resp.ok) {
        const blob = await resp.blob();
        objectUrl = URL.createObjectURL(blob);
        resolvedUrl = objectUrl;
      }
    } catch {
      // Fall back to direct Image load with crossOrigin='anonymous'
    }
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      resolve(null);
    };
    img.src = resolvedUrl;
  });
}

async function renderAnnotatedElImageDataUrl(
  record: InspectionRecord
): Promise<{ dataUrl: string; width: number; height: number } | null> {
  const img = await loadImageForCanvas(record.imageUrl);
  if (!img) return null;

  try {
    const maxDim = 560;
    const scale = Math.min(1, maxDim / Math.max(1, img.naturalWidth, img.naturalHeight));
    const width = Math.max(1, Math.round(img.naturalWidth * scale));
    const height = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return null;
    }

    ctx.drawImage(img, 0, 0, width, height);

    // Draw defect bounding overlays
    record.defects.forEach((defect, idx) => {
      const x = (defect.bbox.x / 100) * width;
      const y = (defect.bbox.y / 100) * height;
      const w = (defect.bbox.width / 100) * width;
      const h = (defect.bbox.height / 100) * height;
      const stroke = DEFECT_COLORS[defect.category] || '#DC2626';

      ctx.strokeStyle = stroke;
      ctx.lineWidth = 3;
      ctx.strokeRect(x, y, w, h);

      ctx.fillStyle = stroke;
      const label = `#${idx + 1} ${defect.category} (${Math.round(defect.confidence * 100)}%)`;
      ctx.font = 'bold 13px sans-serif';
      const textWidth = ctx.measureText(label).width;
      const labelY = y > 22 ? y - 20 : y + 4;
      ctx.fillRect(x, labelY, textWidth + 10, 18);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(label, x + 5, labelY + 13);
    });

    return { dataUrl: canvas.toDataURL('image/jpeg', 0.92), width, height };
  } catch {
    return null;
  }
}

export async function generateInspectionPdfReport(
  record: InspectionRecord,
  progression: ProgressionComparison | null = null
): Promise<void> {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 15;
  let y = 16;

  // Header Banner (Dark Navy #0F2D52)
  doc.setFillColor(15, 45, 82);
  doc.rect(0, 0, pageWidth, 28, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text('SolarInspect — EL Cell Inspection Report', margin, 13);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(
    'Intelligent Solar Cell Defect Detection & Quality Assessment System',
    margin,
    20
  );
  doc.text(`Generated: ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`, pageWidth - margin, 20, {
    align: 'right',
  });

  y = 36;

  // Prototype Disclosure Strip
  doc.setFillColor(241, 245, 249);
  doc.setDrawColor(203, 213, 225);
  doc.rect(margin, y, pageWidth - margin * 2, 10, 'FD');
  doc.setTextColor(51, 65, 85);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.text(
    `Analysis Engine: ${record.analysisSource}${record.isSampleRecord ? ' [DEMO / SAMPLE]' : ''}`,
    margin + 3,
    y + 6.3
  );
  y += 15;

  // Metadata + Annotated EL Image Two-Column Block
  const annotatedImg = await renderAnnotatedElImageDataUrl(record);
  const imgBox = 62;
  if (annotatedImg) {
    const ratio = Math.min(imgBox / annotatedImg.width, imgBox / annotatedImg.height);
    const drawW = annotatedImg.width * ratio;
    const drawH = annotatedImg.height * ratio;
    const drawX = pageWidth - margin - imgBox + (imgBox - drawW) / 2;
    const drawY = y + (imgBox - drawH) / 2;
    doc.setFillColor(11, 18, 32);
    doc.rect(pageWidth - margin - imgBox, y, imgBox, imgBox, 'F');
    doc.addImage(annotatedImg.dataUrl, 'JPEG', drawX, drawY, drawW, drawH);
    doc.setDrawColor(203, 213, 225);
    doc.rect(pageWidth - margin - imgBox, y, imgBox, imgBox);
  }

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('1. Inspection Metadata', margin, y + 4);

  const metaRows: Array<[string, string]> = [
    ['Inspection ID', record.id],
    ['Cell / Wafer ID', record.cellId],
    ['Module Reference', record.moduleRef],
    ['Capture Timestamp', record.dateLabel],
    ['Source Image', record.imageName],
    ['Primary Finding', record.primaryCategory],
    ['Total Defects', String(record.defectCounts.total)],
  ];

  let metaY = y + 10;
  doc.setFontSize(9);
  for (const [k, v] of metaRows) {
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(100, 116, 139);
    doc.text(k, margin, metaY);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(15, 23, 42);
    doc.text(v, margin + 38, metaY);
    metaY += 6.5;
  }

  if (record.operatorNote) {
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(100, 116, 139);
    doc.text('Operator Note', margin, metaY);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(15, 23, 42);
    const noteLines = doc.splitTextToSize(record.operatorNote, 74);
    doc.text(noteLines, margin + 38, metaY);
  }

  y = Math.max(metaY + 10, y + imgBox + 8);

  // Section 2: Quality Assessment
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text('2. Rule-Based Quality Assessment', margin, y);
  y += 5;

  const gradeColor: [number, number, number] =
    record.assessment.grade === 'Grade A'
      ? [21, 128, 61]
      : record.assessment.grade === 'Grade B'
      ? [180, 83, 9]
      : [185, 28, 28];

  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.rect(margin, y, pageWidth - margin * 2, 26, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(...gradeColor);
  doc.text(`${record.assessment.grade} — ${record.assessment.status}`, margin + 4, y + 7);

  doc.setTextColor(15, 23, 42);
  doc.setFontSize(10);
  doc.text(
    `Quality Score: ${record.assessment.score}/100   |   Est. Power Loss: ${record.assessment.estimatedPowerLossPercent}%`,
    pageWidth - margin - 4,
    y + 7,
    { align: 'right' }
  );

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(51, 65, 85);
  const summaryLines = doc.splitTextToSize(
    `${record.assessment.summary} Recommendation: ${record.assessment.recommendation}`,
    pageWidth - margin * 2 - 8
  );
  doc.text(summaryLines, margin + 4, y + 13);
  y += 32;

  // Section 3: Detected Defects Table
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text('3. Detected Defects Breakdown', margin, y);
  y += 5;

  if (record.defects.length === 0) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(21, 128, 61);
    doc.text('No defects detected. Cell surface exhibits uniform electroluminescence.', margin, y + 4);
    y += 12;
  } else {
    doc.setFillColor(241, 245, 249);
    doc.rect(margin, y, pageWidth - margin * 2, 7, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(51, 65, 85);
    doc.text('#', margin + 2, y + 4.8);
    doc.text('Defect Category', margin + 10, y + 4.8);
    doc.text('Confidence', margin + 56, y + 4.8);
    doc.text('Severity', margin + 84, y + 4.8);
    doc.text('Area %', margin + 110, y + 4.8);
    doc.text('BBox (x,y,w,h)', margin + 132, y + 4.8);
    y += 7;

    doc.setFont('helvetica', 'normal');
    doc.setTextColor(15, 23, 42);
    record.defects.forEach((d, idx) => {
      doc.text(String(idx + 1), margin + 2, y + 5);
      doc.text(d.category, margin + 10, y + 5);
      doc.text(`${Math.round(d.confidence * 100)}%`, margin + 56, y + 5);
      doc.text(d.severity, margin + 84, y + 5);
      doc.text(`${d.areaPercent.toFixed(1)}%`, margin + 110, y + 5);
      doc.text(
        `[${d.bbox.x}, ${d.bbox.y}, ${d.bbox.width}, ${d.bbox.height}]`,
        margin + 132,
        y + 5
      );
      doc.setDrawColor(226, 232, 240);
      doc.line(margin, y + 7, pageWidth - margin, y + 7);
      y += 7.5;
    });
    y += 6;
  }

  // Section 4: Historical Progression Comparison (if available)
  if (progression && y < 245) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(15, 23, 42);
    doc.text('4. Historical Defect Progression Comparison', margin, y);
    y += 5;

    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.rect(margin, y, pageWidth - margin * 2, 28, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(15, 45, 82);
    doc.text(
      `Progression Status: Defects ${progression.status}  |  Defect Count Delta: ${
        progression.defectCountDelta >= 0
          ? `+${progression.defectCountDelta}`
          : progression.defectCountDelta
      }  |  Score Delta: ${
        progression.scoreDelta >= 0 ? `+${progression.scoreDelta}` : progression.scoreDelta
      } pts`,
      margin + 4,
      y + 7
    );

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(51, 65, 85);
    doc.text(
      `Previous (${progression.previous.id} · ${progression.previous.dateLabel}): ${progression.previous.defectCounts.total} defects, Score ${progression.previous.assessment.score} (${progression.previous.assessment.grade})`,
      margin + 4,
      y + 13.5
    );
    doc.text(
      `Current (${progression.current.id} · ${progression.current.dateLabel}): ${progression.current.defectCounts.total} defects, Score ${progression.current.assessment.score} (${progression.current.assessment.grade})`,
      margin + 4,
      y + 19
    );
    const progSummary = doc.splitTextToSize(progression.summary, pageWidth - margin * 2 - 8);
    doc.text(progSummary, margin + 4, y + 24.5);
  }

  // Footer
  doc.setFontSize(8);
  doc.setTextColor(148, 163, 184);
  doc.text(
    `SolarInspect Inspection Report — Engine: ${record.analysisSource}`,
    margin,
    287
  );

  doc.save(`SolarInspect_${record.id}_${record.cellId}.pdf`);
}
