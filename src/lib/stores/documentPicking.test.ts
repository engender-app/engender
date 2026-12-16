import { beforeEach, describe, expect, test, vi } from 'vitest';

const { pick, cameraPick, cameraRecheck, FakeCameraDeniedError, acceptDocumentFile, toast, androidPickedBytes, PickDeferredError, FakeUnsupportedImageError, FakeDocumentRefusedError } = vi.hoisted(() => {
  class PickDeferredError extends Error {
    constructor(readonly tokens: string[]) {
      super('pick-deferred');
    }
  }
  class FakeUnsupportedImageError extends Error {
    readonly kind: 'heic' | 'unreadable';
    constructor(kind: 'heic' | 'unreadable') {
      super(kind);
      this.kind = kind;
    }
  }
  class FakeDocumentRefusedError extends Error {
    readonly kind: 'unsupported' | 'too-large';
    constructor(kind: 'unsupported' | 'too-large') {
      super(kind);
      this.kind = kind;
    }
  }
  class FakeCameraDeniedError extends Error {}
  return {
    pick: vi.fn(),
    cameraPick: vi.fn(),
    cameraRecheck: vi.fn(),
    FakeCameraDeniedError,
    acceptDocumentFile: vi.fn(),
    toast: vi.fn(),
    androidPickedBytes: vi.fn(),
    PickDeferredError,
    FakeUnsupportedImageError,
    FakeDocumentRefusedError
  };
});

vi.mock('#lib/paraglide/messages.js', () => ({
  m: {
    picked_while_locked_added: () => 'added',
    picked_while_locked_lost: () => 'lost',
    picker_failed: () => 'picker-failed',
    photo_heic: () => 'heic',
    document_too_large: () => 'too-large',
    document_unsupported_file: () => 'unsupported',
    photo_camera_denied: () => 'camera-denied'
  }
}));
vi.mock('./toasts.svelte', () => ({ toast }));
vi.mock('../data/documents/accept', () => ({
  acceptDocumentFile,
  DocumentRefusedError: FakeDocumentRefusedError
}));
vi.mock('../data/photos/normalize', () => ({
  UnsupportedImageError: FakeUnsupportedImageError
}));
vi.mock('./lock.svelte', () => ({ isSessionLocked: () => false }));
vi.mock('../data/photos/picker', () => ({
  documentPicker: () => ({ pick }),
  cameraPhotoPicker: () => ({ pick: cameraPick, recheck: cameraRecheck }),
  CameraDeniedError: FakeCameraDeniedError,
  androidPickedBytes,
  PickDeferredError
}));

import { claimPendingDocument, pickDocument } from './documentPicking';
import { PhotoTooLargeError } from '../data/photos/limits';
import { dropPending } from './pendingPick';

const ACCEPTED = { pdfBytes: new Uint8Array([1]), thumb: null };

describe('pickDocument', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  test('accepts the one file the picker returns, whichever platform answered', async () => {
    pick.mockResolvedValue([new Uint8Array([9, 9])]);
    acceptDocumentFile.mockResolvedValue(ACCEPTED);

    const picked = await pickDocument();

    expect(picked).toBe(ACCEPTED);
    expect(acceptDocumentFile).toHaveBeenCalledWith(new Uint8Array([9, 9]));
    expect(toast).not.toHaveBeenCalled();
  });

  test('is null if the picker is backed out of, without toasting', async () => {
    pick.mockResolvedValue([]);

    const picked = await pickDocument();

    expect(picked).toBeNull();
    expect(acceptDocumentFile).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
  });

  test('toasts and returns null if the picker itself fails - a refused URI included', async () => {
    // Same shape as an Android URI the content provider will not open:
    // the native side rejects the call, this never throws past pickDocument.
    pick.mockRejectedValue(new Error('could not read selected file'));

    const picked = await pickDocument();

    expect(picked).toBeNull();
    expect(toast).toHaveBeenCalledWith('picker-failed');
  });

  test('toasts the too-large message and returns null when the picker itself refuses an oversized file', async () => {
    // The ceiling check now runs before the read, in picker.ts (web) and
    // PhotosPlugin.java (Android) - so the rejection can arrive here too,
    // not only from acceptDocumentFile() below.
    pick.mockRejectedValue(new FakeDocumentRefusedError('too-large'));

    const picked = await pickDocument();

    expect(picked).toBeNull();
    expect(toast).toHaveBeenCalledWith('too-large');
  });

  test('toasts the HEIC message and returns null for an unreadable HEIC file', async () => {
    pick.mockResolvedValue([new Uint8Array([9])]);
    acceptDocumentFile.mockRejectedValue(new FakeUnsupportedImageError('heic'));

    const picked = await pickDocument();

    expect(picked).toBeNull();
    expect(toast).toHaveBeenCalledWith('heic');
  });

  test('toasts the too-large message and returns null for an oversized file', async () => {
    pick.mockResolvedValue([new Uint8Array([9])]);
    acceptDocumentFile.mockRejectedValue(new FakeDocumentRefusedError('too-large'));

    const picked = await pickDocument();

    expect(picked).toBeNull();
    expect(toast).toHaveBeenCalledWith('too-large');
  });

  test('toasts the unsupported message and returns null for anything else refused', async () => {
    pick.mockResolvedValue([new Uint8Array([9])]);
    acceptDocumentFile.mockRejectedValue(new FakeDocumentRefusedError('unsupported'));

    const picked = await pickDocument();

    expect(picked).toBeNull();
    expect(toast).toHaveBeenCalledWith('unsupported');
  });
});

describe('pickDocument from the camera', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  test('one captured page is accepted as the one document, the file picker never opened', async () => {
    cameraPick.mockResolvedValue([new Uint8Array([7, 7])]);
    acceptDocumentFile.mockResolvedValue(ACCEPTED);

    const picked = await pickDocument('document', 'camera');

    expect(picked).toBe(ACCEPTED);
    expect(acceptDocumentFile).toHaveBeenCalledWith(new Uint8Array([7, 7]));
    expect(pick).not.toHaveBeenCalled();
  });

  test('is null without a toast when the camera is closed without a shot', async () => {
    cameraPick.mockResolvedValue([]);

    expect(await pickDocument('document', 'camera')).toBeNull();
    expect(toast).not.toHaveBeenCalled();
  });

  test('a refused camera permission toasts the message that says where to turn it on', async () => {
    cameraPick.mockRejectedValue(new FakeCameraDeniedError('camera permission denied'));

    expect(await pickDocument('document', 'camera')).toBeNull();
    expect(toast).toHaveBeenCalledWith('camera-denied');
  });
});

describe('pickDocument from the camera, oversized', () => {
  test('a shot over the photo ceiling toasts the too-large message', async () => {
    vi.resetAllMocks();
    cameraPick.mockRejectedValue(new PhotoTooLargeError());

    expect(await pickDocument('document', 'camera')).toBeNull();
    expect(toast).toHaveBeenCalledWith('too-large');
  });
});

describe('a document that comes back while the app is locked', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    dropPending();
    vi.stubGlobal('location', { pathname: '/media/documents' });
  });

  test('is kept by token and opens the import after the unlock', async () => {
    pick.mockRejectedValue(new PickDeferredError(['tok']));
    androidPickedBytes.mockResolvedValue(new Uint8Array([5]));
    acceptDocumentFile.mockResolvedValue(ACCEPTED);

    expect(await pickDocument('document')).toBeNull();
    expect(androidPickedBytes).not.toHaveBeenCalled();

    expect(await claimPendingDocument()).toBe(ACCEPTED);
    expect(androidPickedBytes).toHaveBeenCalledWith('tok');
  });
});
