import sharp from 'sharp';

/**
 * The copy of a photo that leaves for a third party.
 *
 * Never the original: re-encoding drops the EXIF, and with it where and on
 * which phone the picture was taken. 1600px keeps small print legible and is
 * what the web client uploads anyway.
 */
export const imageForReading = (original: Buffer): Promise<Buffer> =>
  sharp(original)
    .rotate()
    .resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 85 })
    .toBuffer();
