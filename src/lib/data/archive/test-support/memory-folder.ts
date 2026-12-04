/* A picked folder in memory, with the browser's directory-handle surface (BackupFolder), the
   permission a browser would answer, and the ways a real one goes wrong. For the Node tier;
   the browser tier uses a real OPFS handle. */

import type { BackupFolder } from '../web-folder-backup.ts';

type Permission = 'granted' | 'prompt' | 'denied';

/** A folder in memory, with the permission a browser would answer and the ways a real one
    goes wrong: a write that lands different bytes, and a permission taken away part way. */
export function memoryFolder(options: { permission?: Permission; garble?: boolean; revokeOnWrite?: boolean } = {}) {
  const files = new Map<string, Uint8Array>();
  const asked: string[] = [];
  let permission: Permission = options.permission ?? 'granted';
  const folder: BackupFolder = {
    name: 'Backups',
    async queryPermission() {
      asked.push('query');
      return permission;
    },
    async requestPermission() {
      asked.push('request');
      return permission;
    },
    async getFileHandle(name, { create } = {}) {
      if (permission !== 'granted') throw new DOMException('no access', 'NotAllowedError');
      if (!files.has(name) && !create) throw new DOMException('missing', 'NotFoundError');
      return {
        async createWritable() {
          const parts: Uint8Array[] = [];
          return {
            async write(piece: Uint8Array) {
              if (options.revokeOnWrite) {
                permission = 'prompt';
                throw new DOMException('no access', 'NotAllowedError');
              }
              parts.push(piece.slice());
            },
            async close() {
              const whole = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
              let at = 0;
              for (const part of parts) {
                whole.set(part, at);
                at += part.length;
              }
              if (options.garble) whole[whole.length - 1] ^= 0xff;
              files.set(name, whole);
            },
            async abort() {}
          };
        },
        async getFile() {
          return new Blob([files.get(name) as Uint8Array<ArrayBuffer>]);
        }
      };
    },
    async removeEntry(name) {
      files.delete(name);
    }
  };
  return {
    folder,
    files,
    asked,
    /** What the browser answers from now on, as a revoke or a grant in its settings would. */
    setPermission(next: Permission) {
      permission = next;
    }
  };
}
