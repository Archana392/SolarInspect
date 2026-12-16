/**
 * Converts a visible-light camera capture of a solar cell/panel into a
 * monochrome Electroluminescence (EL)-style image while preserving exact
 * pixel coordinates so defect bounding boxes remain 1:1 aligned.
 */
export async function convertImageDataUrlToElPhoto(
  sourceDataUrl: string
): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const maxDim = 1400;
        const scale = Math.min(
          1,
          maxDim / Math.max(1, img.naturalWidth, img.naturalHeight)
        );
        const width = Math.max(1, Math.round(img.naturalWidth * scale));
        const height = Math.max(1, Math.round(img.naturalHeight * scale));

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Could not initialize canvas context for EL conversion.'));
          return;
        }

        ctx.drawImage(img, 0, 0, width, height);
        const imgData = ctx.getImageData(0, 0, width, height);
        const { data } = imgData;
        const total = width * height;
        const rawLum = new Float32Array(total);
        const hist = new Uint32Array(256);

        for (let i = 0; i < total; i++) {
          const idx = i * 4;
          const r = data[idx];
          const g = data[idx + 1];
          const b = data[idx + 2];
          // Weighted luminance biased slightly toward green/blue silicon wafer signal
          const l = 0.24 * r + 0.48 * g + 0.28 * b;
          rawLum[i] = l;
          hist[Math.min(255, Math.max(0, Math.round(l)))]++;
        }

        // Percentile normalization (3% low -> 96% high) to lift silicon wafer midtones into EL range
        const lowTarget = Math.floor(total * 0.03);
        const highTarget = Math.floor(total * 0.96);
        let acc = 0;
        let minP = 0;
        let maxP = 255;
        for (let i = 0; i < 256; i++) {
          acc += hist[i];
          if (acc >= lowTarget) {
            minP = i;
            break;
          }
        }
        acc = 0;
        for (let i = 0; i < 256; i++) {
          acc += hist[i];
          if (acc >= highTarget) {
            maxP = i;
            break;
          }
        }
        const span = Math.max(24, maxP - minP);

        const stretched = new Float32Array(total);
        for (let i = 0; i < total; i++) {
          const norm = Math.max(0, Math.min(1, (rawLum[i] - minP) / span));
          // Lift midtones (gamma 0.78) to emulate glowing EL silicon luminescence
          stretched[i] = Math.pow(norm, 0.78) * 255;
        }

        // Local unsharp + dark-crack/edge contrast pass
        for (let y = 0; y < height; y++) {
          for (let x = 0; x < width; x++) {
            const i = y * width + x;
            let localSum = 0;
            let count = 0;

            if (x > 0 && x < width - 1 && y > 0 && y < height - 1) {
              localSum =
                stretched[i - width - 1] +
                stretched[i - width] +
                stretched[i - width + 1] +
                stretched[i - 1] +
                stretched[i + 1] +
                stretched[i + width - 1] +
                stretched[i + width] +
                stretched[i + width + 1];
              count = 8;
            }

            const center = stretched[i];
            let elVal = center;
            if (count > 0) {
              const localMean = localSum / count;
              const detail = center - localMean;
              // Crisp unsharp detail + emphasize darker cracks/fractures slightly stronger
              elVal =
                detail < -6
                  ? center + detail * 0.85
                  : center + detail * 0.45;
            }

            const clamped = Math.max(0, Math.min(255, elVal));
            const idx = i * 4;
            // Cool industrial monochrome EL palette
            data[idx] = Math.round(clamped * 0.94);
            data[idx + 1] = Math.round(clamped * 0.98);
            data[idx + 2] = Math.min(255, Math.round(clamped * 1.03));
            data[idx + 3] = 255;
          }
        }

        ctx.putImageData(imgData, 0, 0);
        resolve(canvas.toDataURL('image/jpeg', 0.92));
      } catch (err) {
        reject(err instanceof Error ? err : new Error('Failed to convert photo to EL view.'));
      }
    };
    img.onerror = () => reject(new Error('Could not load captured image for EL conversion.'));
    img.src = sourceDataUrl;
  });
}
