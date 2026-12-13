import { beforeEach, describe, expect, test, vi } from 'vitest';

vi.mock('../../platform', () => ({ isNative: vi.fn() }));
vi.mock('../photos/native-bridge', () => ({
  nativePhotos: { pickImages: vi.fn(), captureImage: vi.fn(), pickDocument: vi.fn() }
}));
vi.mock('../photos/picker', () => ({ androidPickedBytes: vi.fn() }));
vi.mock('../fileDialog', () => ({ chooseFiles: vi.fn() }));
vi.mock('./ocr-engine', () => ({ tesseractLabOcrEngine: vi.fn() }));

import { isNative } from '../../platform';
import { nativePhotos } from '../photos/native-bridge';
import { chooseFiles } from '../fileDialog';
import { PHOTO_SIZE_CEILING, PhotoTooLargeError } from '../photos/limits';
import { DOCUMENT_SIZE_CEILING } from '../documents/limits';
import { platformImageSource } from './ocr-adapters';
import { PdfRefusedError } from './pdf-pages';

const fakeFile = (size: number): File =>
  ({ size, arrayBuffer: vi.fn(async () => new Uint8Array([1]).buffer) }) as unknown as File;

describe('platformImageSource', () => {
  beforeEach(() => vi.resetAllMocks());

  /* The lab read whatever it was given whole, with no byte limit. */
  test('refuses a web file over the photo ceiling without reading it', async () => {
    vi.mocked(isNative).mockReturnValue(false);
    const big = fakeFile(PHOTO_SIZE_CEILING + 1);
    vi.mocked(chooseFiles).mockResolvedValue([big]);

    await expect(platformImageSource().pickImage('gallery')).rejects.toBeInstanceOf(PhotoTooLargeError);
    expect(big.arrayBuffer).not.toHaveBeenCalled();
  });

  test('reads a web file at exactly the ceiling', async () => {
    vi.mocked(isNative).mockReturnValue(false);
    const file = fakeFile(PHOTO_SIZE_CEILING);
    vi.mocked(chooseFiles).mockResolvedValue([file]);

    expect(await platformImageSource().pickImage('gallery')).toEqual(new Uint8Array([1]));
  });

  test('says too-large for the native refusal the same way', async () => {
    vi.mocked(isNative).mockReturnValue(true);
    vi.mocked(nativePhotos.pickImages).mockRejectedValue(new Error('too-large'));

    await expect(platformImageSource().pickImage('gallery')).rejects.toBeInstanceOf(PhotoTooLargeError);
  });

  test('asks the Android picker for one image', async () => {
    vi.mocked(isNative).mockReturnValue(true);
    vi.mocked(nativePhotos.pickImages).mockResolvedValue({ tokens: [] });

    await platformImageSource().pickImage('gallery');

    expect(nativePhotos.pickImages).toHaveBeenCalledWith({ multiple: false });
  });

  test('refuses a web PDF over the size ceiling without reading it', async () => {
    vi.mocked(isNative).mockReturnValue(false);
    const big = fakeFile(DOCUMENT_SIZE_CEILING + 1);
    vi.mocked(chooseFiles).mockResolvedValue([big]);

    await expect(platformImageSource().pickPdf()).rejects.toMatchObject({ reason: 'too-large' });
    expect(big.arrayBuffer).not.toHaveBeenCalled();
  });

  test('a dismissed PDF picker is null on the web and on Android', async () => {
    vi.mocked(isNative).mockReturnValue(false);
    vi.mocked(chooseFiles).mockResolvedValue([]);
    expect(await platformImageSource().pickPdf()).toBeNull();

    vi.mocked(isNative).mockReturnValue(true);
    vi.mocked(nativePhotos.pickDocument).mockResolvedValue({ token: null });
    expect(await platformImageSource().pickPdf()).toBeNull();
  });

  test('says too-large for the native document refusal', async () => {
    vi.mocked(isNative).mockReturnValue(true);
    vi.mocked(nativePhotos.pickDocument).mockRejectedValue(new Error('too-large'));

    await expect(platformImageSource().pickPdf()).rejects.toBeInstanceOf(PdfRefusedError);
  });

  test('a picked file that is not a PDF is unreadable', async () => {
    vi.mocked(isNative).mockReturnValue(false);
    vi.mocked(chooseFiles).mockResolvedValue([fakeFile(1)]);

    await expect(platformImageSource().pickPdf()).rejects.toMatchObject({ reason: 'unreadable' });
  });
});
