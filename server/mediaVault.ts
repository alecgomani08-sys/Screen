import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { pipeline } from 'node:stream/promises';
import type { Request, Response } from 'express';

const STORAGE_ROOT = path.resolve(process.cwd(), 'data', 'vault');
const COMPRESSED_DIR = path.join(STORAGE_ROOT, 'compressed');
const RESTORED_DIR = path.join(STORAGE_ROOT, 'restored');
const TRAILERS_DIR = path.join(STORAGE_ROOT, 'trailers');
const POSTERS_DIR = path.join(STORAGE_ROOT, 'posters');

for (const dir of [STORAGE_ROOT, COMPRESSED_DIR, RESTORED_DIR, TRAILERS_DIR, POSTERS_DIR]) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

export function safeResolveInDir(baseDir: string, unsafeFilename: string): string {
  const sanitized = path.basename(unsafeFilename).replace(/[^a-zA-Z0-9._-]/g, '_');
  const resolved = path.resolve(baseDir, sanitized);
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new Error('Invalid storage path');
  }
  return resolved;
}

export interface StoredCompressedResult {
  key: string;
  originalSizeBytes: number;
  compressedSizeBytes: number;
  checksumSha256: string;
}

export interface StorageProvider {
  name: string;
  saveCompressedMovie(sourceBuffer: Buffer, keyPrefix: string, isAlreadyGzipped?: boolean): Promise<StoredCompressedResult>;
  restoreMovieForPlayback(compressedKey: string): Promise<string>;
  getTrailerFilePath(trailerKey: string): string;
  getPosterFilePath(posterKey: string): string;
}

export class LocalVaultStorageProvider implements StorageProvider {
  name = 'local-gzip-vault';

  async saveCompressedMovie(
    sourceBuffer: Buffer,
    keyPrefix: string,
    isAlreadyGzipped = false
  ): Promise<StoredCompressedResult> {
    const cleanPrefix = keyPrefix.replace(/[^a-zA-Z0-9_-]/g, '_');
    const key = `${cleanPrefix}_${crypto.randomBytes(4).toString('hex')}.mp4.gz`;
    const targetPath = safeResolveInDir(COMPRESSED_DIR, key);

    let compressedBuffer: Buffer;
    let originalSizeBytes: number;

    if (isAlreadyGzipped) {
      compressedBuffer = sourceBuffer;
      try {
        const decompressed = zlib.gunzipSync(sourceBuffer);
        originalSizeBytes = decompressed.length;
      } catch {
        compressedBuffer = zlib.gzipSync(sourceBuffer, { level: 6 });
        originalSizeBytes = sourceBuffer.length;
      }
    } else {
      originalSizeBytes = sourceBuffer.length;
      compressedBuffer = zlib.gzipSync(sourceBuffer, { level: 6 });
    }

    const checksumSha256 = crypto.createHash('sha256').update(compressedBuffer).digest('hex');
    await fs.promises.writeFile(targetPath, compressedBuffer);

    return {
      key,
      originalSizeBytes,
      compressedSizeBytes: compressedBuffer.length,
      checksumSha256,
    };
  }

  async restoreMovieForPlayback(compressedKey: string): Promise<string> {
    const compressedPath = safeResolveInDir(COMPRESSED_DIR, compressedKey);
    if (!fs.existsSync(compressedPath)) {
      throw new Error('Compressed master film archive not found');
    }

    const restoredFilename = compressedKey.replace(/\.gz$/i, '');
    const restoredPath = safeResolveInDir(RESTORED_DIR, restoredFilename);

    if (fs.existsSync(restoredPath)) {
      const stat = await fs.promises.stat(restoredPath);
      if (stat.size > 0) {
        return restoredPath;
      }
    }

    const tempPath = `${restoredPath}.tmp_${crypto.randomBytes(4).toString('hex')}`;
    await pipeline(
      fs.createReadStream(compressedPath),
      zlib.createGunzip(),
      fs.createWriteStream(tempPath)
    );
    await fs.promises.rename(tempPath, restoredPath);
    return restoredPath;
  }

  saveTrailerBuffer(buffer: Buffer, keyPrefix: string, ext = '.mp4'): string {
    const safeExt = ext === '.webm' ? '.webm' : '.mp4';
    const cleanPrefix = keyPrefix.replace(/[^a-zA-Z0-9_-]/g, '_');
    const key = `${cleanPrefix}_${crypto.randomBytes(4).toString('hex')}${safeExt}`;
    const targetPath = safeResolveInDir(TRAILERS_DIR, key);
    fs.writeFileSync(targetPath, buffer);
    return key;
  }

  savePosterBuffer(buffer: Buffer, keyPrefix: string, mimeType: string): string {
    let ext = '.jpg';
    if (mimeType === 'image/png') ext = '.png';
    else if (mimeType === 'image/webp') ext = '.webp';
    const cleanPrefix = keyPrefix.replace(/[^a-zA-Z0-9_-]/g, '_');
    const key = `${cleanPrefix}_${crypto.randomBytes(4).toString('hex')}${ext}`;
    const targetPath = safeResolveInDir(POSTERS_DIR, key);
    fs.writeFileSync(targetPath, buffer);
    return key;
  }

  getTrailerFilePath(trailerKey: string): string {
    return safeResolveInDir(TRAILERS_DIR, trailerKey);
  }

  getPosterFilePath(posterKey: string): string {
    return safeResolveInDir(POSTERS_DIR, posterKey);
  }

  hasTrailer(trailerKey: string): boolean {
    try {
      return fs.existsSync(this.getTrailerFilePath(trailerKey));
    } catch {
      return false;
    }
  }

  hasCompressedMaster(compressedKey: string): boolean {
    try {
      return fs.existsSync(safeResolveInDir(COMPRESSED_DIR, compressedKey));
    } catch {
      return false;
    }
  }
}

export const mediaVault = new LocalVaultStorageProvider();

export async function streamVideoWithRange(
  req: Request,
  res: Response,
  filePath: string
): Promise<void> {
  if (!fs.existsSync(filePath)) {
    res.status(404).json({ error: 'Video stream unavailable' });
    return;
  }

  const stat = await fs.promises.stat(filePath);
  const fileSize = stat.size;
  const contentType = filePath.endsWith('.webm') ? 'video/webm' : 'video/mp4';
  const range = req.headers.range;

  if (range) {
    const match = /^bytes=(\d+)-(\d*)$/.exec(range);
    if (!match) {
      res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
      return;
    }
    const start = Number.parseInt(match[1], 10);
    const requestedEnd = match[2] ? Number.parseInt(match[2], 10) : Math.min(start + 1024 * 512 - 1, fileSize - 1);
    const end = Math.min(requestedEnd, fileSize - 1);

    if (start >= fileSize || start > end) {
      res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
      return;
    }

    const chunkSize = end - start + 1;
    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${fileSize}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': chunkSize,
      'Content-Type': contentType,
      'Cache-Control': 'private, max-age=3600',
    });

    const stream = fs.createReadStream(filePath, { start, end });
    stream.on('error', () => {
      if (!res.headersSent) res.status(500).end();
    });
    stream.pipe(res);
  } else {
    res.writeHead(200, {
      'Content-Length': fileSize,
      'Content-Type': contentType,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'private, max-age=3600',
    });
    const stream = fs.createReadStream(filePath);
    stream.on('error', () => {
      if (!res.headersSent) res.status(500).end();
    });
    stream.pipe(res);
  }
}
