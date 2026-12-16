const MAX_BYTES = 102400; // 100 KB
const MAX_DIMENSION = 800;

function loadImageFromFile(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Gagal memuat gambar yang dipilih.'));
    };
    img.src = url;
  });
}

function canvasToBlob(canvas, mime, quality) {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mime, quality);
  });
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Gagal membaca hasil kompresi.'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Resize image proportionally <= 800x800 and compress via Canvas API to <= 100 KB (WebP with JPEG fallback).
 */
export async function compressProductImage(file) {
  const img = await loadImageFromFile(file);
  const origW = img.naturalWidth || img.width;
  const origH = img.naturalHeight || img.height;

  const maxDims = [MAX_DIMENSION, 640, 480, 360];
  const qualities = [0.84, 0.72, 0.60, 0.48, 0.36, 0.25, 0.16];
  const mimes = ['image/webp', 'image/jpeg'];

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');

  let bestBlob = null;
  let finalMime = 'image/webp';
  let finalW = origW;
  let finalH = origH;

  for (const maxDim of maxDims) {
    const ratio = Math.min(1, maxDim / Math.max(origW, origH));
    finalW = Math.max(1, Math.round(origW * ratio));
    finalH = Math.max(1, Math.round(origH * ratio));
    canvas.width = finalW;
    canvas.height = finalH;

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, finalW, finalH);
    ctx.drawImage(img, 0, 0, finalW, finalH);

    for (const mime of mimes) {
      for (const q of qualities) {
        const blob = await canvasToBlob(canvas, mime, q);
        if (!blob) continue;
        // Skip webp if browser silently fell back to png and became huge
        if (mime === 'image/webp' && blob.type !== 'image/webp') {
          break;
        }
        bestBlob = blob;
        finalMime = blob.type || mime;
        if (blob.size <= MAX_BYTES) {
          const ext = finalMime === 'image/webp' ? 'webp' : 'jpg';
          const baseName = (file.name || 'product').replace(/\.[^.]+$/, '');
          const compressedFile = new File([blob], `${baseName}.${ext}`, { type: finalMime });
          const dataUrl = await blobToDataUrl(blob);
          return {
            file: compressedFile,
            dataUrl,
            sizeKb: Math.max(1, Math.ceil(blob.size / 1024)),
            bytes: blob.size,
            width: finalW,
            height: finalH,
          };
        }
      }
    }
  }

  if (!bestBlob) {
    throw new Error('Kompresi gambar gagal dijalankan pada browser ini.');
  }

  const ext = finalMime === 'image/webp' ? 'webp' : 'jpg';
  const compressedFile = new File([bestBlob], `product.${ext}`, { type: finalMime });
  const dataUrl = await blobToDataUrl(bestBlob);
  return {
    file: compressedFile,
    dataUrl,
    sizeKb: Math.max(1, Math.ceil(bestBlob.size / 1024)),
    bytes: bestBlob.size,
    width: finalW,
    height: finalH,
  };
}
