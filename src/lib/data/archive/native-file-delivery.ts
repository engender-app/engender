import type { Delivery } from './deliver';
import { nativeFileDelivery } from './native-file-delivery-bridge';

const PIECE_BYTES = 1024 * 1024;

export async function deliverNativeFile(file: {
  fileName: string;
  type: string;
  recordBackup?: boolean;
  body: AsyncIterable<Uint8Array>;
}): Promise<Delivery> {
  const { createSHA256 } = await import('hash-wasm');
  const digest = await createSHA256();
  const { transferId } = await nativeFileDelivery.beginFile({ fileName: file.fileName, type: file.type, recordBackup: file.recordBackup });
  try {
    let byteLength = 0;
    for await (const piece of file.body) {
      digest.update(piece);
      for (let at = 0; at < piece.length; at += PIECE_BYTES) {
        const bytes = piece.subarray(at, at + PIECE_BYTES);
        let binary = '';
        for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
        await nativeFileDelivery.appendFile({ transferId, offset: byteLength, base64: btoa(binary) });
        byteLength += bytes.length;
      }
    }
    const { saved } = await nativeFileDelivery.finishFile({ transferId, byteLength, sha256: digest.digest('hex') });
    return saved ? 'downloaded' : 'cancelled';
  } finally {
    await nativeFileDelivery.abortFile({ transferId }).catch(() => {});
  }
}
