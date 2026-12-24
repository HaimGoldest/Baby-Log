/** Longest side of a stored photo, in pixels. The largest avatar shows 80. */
const PHOTO_MAX_SIDE_PX = 1024;

/** Encoder quality, for WebP and JPEG alike. */
const PHOTO_QUALITY = 0.85;

/**
 * Turns an image file into one ready to upload: upright, at most
 * `PHOTO_MAX_SIDE_PX` on its longest side, and without the original's metadata
 * (a camera photo can carry its GPS position).
 *
 * Rejects when the browser cannot read the file as an image.
 */
export async function preparePhoto(file: Blob): Promise<File> {
  const url = URL.createObjectURL(file);

  try {
    // An <img> rather than createImageBitmap: browsers apply the EXIF rotation
    // to it, in its size and when it is drawn, which Safari has not always
    // done for bitmaps.
    const image = new Image();
    image.src = url;
    await image.decode();

    return await encodePhoto(image, image.naturalWidth, image.naturalHeight);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Draws `source` scaled down to the stored size and encodes it as WebP, or as
 * JPEG where the browser cannot write WebP. The file's `type` is always that
 * of the encoded bytes.
 *
 * The drawing happens before this returns its promise, so a video source can
 * be stopped right after the call.
 */
export async function encodePhoto(
  source: CanvasImageSource,
  width: number,
  height: number,
): Promise<File> {
  if (!width || !height) throw new Error('The photo has no pixels.');

  const scale = Math.min(1, PHOTO_MAX_SIDE_PX / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));

  const context = canvas.getContext('2d');
  context.imageSmoothingQuality = 'high';
  context.drawImage(source, 0, 0, canvas.width, canvas.height);

  // A browser that cannot write a format does not fail: it returns a PNG
  // (Safari, for WebP) or null. Only the blob's own type tells.
  const webp = await toBlob(canvas, 'image/webp');
  if (webp?.type === 'image/webp') {
    return new File([webp], 'photo.webp', { type: webp.type });
  }

  // JPEG has no transparency: without a backdrop, clear areas turn black.
  context.globalCompositeOperation = 'destination-over';
  context.fillStyle = 'white';
  context.fillRect(0, 0, canvas.width, canvas.height);

  const jpeg = await toBlob(canvas, 'image/jpeg');
  if (jpeg?.type !== 'image/jpeg') {
    throw new Error('The browser could not encode the photo.');
  }
  return new File([jpeg], 'photo.jpg', { type: jpeg.type });
}

function toBlob(canvas: HTMLCanvasElement, type: string): Promise<Blob | null> {
  return new Promise((resolve) =>
    canvas.toBlob(resolve, type, PHOTO_QUALITY),
  );
}
