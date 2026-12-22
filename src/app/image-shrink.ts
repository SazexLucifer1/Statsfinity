/**
 * Längste Kante hochgeladener Bilder in Pixeln. Vorher ging jede Datei unverändert in den Storage:
 * ein Profilbild mit 3 MB für einen Kreis von 100 px (22.12.2026).
 */
export const UPLOAD_MAX_EDGE = {
  avatar: 512,
  /** Kartenbild in 300 DPI wie Scryfalls eigene Druckfassung - reicht auch für den PDF-Druck. */
  card: 1040,
  primer: 1600,
  background: 2560,
} as const;

const JPEG_QUALITY = 0.88;

/**
 * Verkleinert ein Bild vor dem Hochladen. Mit Transparenz als WebP (Safari kann das nicht
 * schreiben und liefert PNG), sonst als JPEG. Die Datei bleibt unverändert bei GIF (Animation) und
 * SVG, wenn der Browser sie nicht lesen kann, oder wenn das Ergebnis nicht kleiner wäre.
 *
 * createImageBitmap statt <img> mit blob:-Adresse: die ließe die CSP in public/_headers nicht zu.
 */
export async function shrinkImage(file: File, maxEdge: number): Promise<File> {
  if (file.type === 'image/gif' || file.type === 'image/svg+xml') return file;
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();

    const type =
      file.type !== 'image/jpeg' && hasTransparency(ctx, canvas) ? 'image/webp' : 'image/jpeg';
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, type, JPEG_QUALITY),
    );
    if (!blob || blob.size >= file.size) return file;
    // blob.type statt type: Kann der Browser das Format nicht schreiben, ist es PNG.
    const extension = blob.type === 'image/jpeg' ? 'jpg' : blob.type.replace('image/', '');
    return new File([blob], `${file.name.replace(/\.[^.]*$/, '')}.${extension}`, {
      type: blob.type,
    });
  } catch (e) {
    console.warn('Bild ließ sich nicht verkleinern, es wird unverändert hochgeladen:', e);
    return file;
  }
}

function hasTransparency(ctx: CanvasRenderingContext2D, canvas: HTMLCanvasElement): boolean {
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  for (let i = 3; i < data.length; i += 4) if (data[i] < 250) return true;
  return false;
}
