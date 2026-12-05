/* A picked folder in memory, with the browser's directory-handle surface (BackupFolder), the
   permission a browser would answer, and the ways a real one goes wrong. For the Node tier;
   the browser tier uses a real OPFS handle. */

import type { BackupFolder } from '../web-folder-backup.ts';

type Permission = 'granted' | 'prompt' | 'denied';

/** A folder in memory, with the permission a browser would answer and the ways a real one
    goes wrong: a write that lands different bytes, and a permission taken away part way. A
    file's modification time is the clock's when its write closed, as a browser's is. */
export function memoryFolder(options: { permission?: Permission; garble?: boolean; revokeOnWrite?: boolean } = {}) {
  const files = new Map<string, Uint8Array>();
  const modified = new Map<string, number>();
  const subfolders = new Set<string>();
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
              modified.set(name, Date.now());
            },
            async abort() {}
          };
        },
        async getFile() {
          if (!files.has(name)) throw new DOMException('missing', 'NotFoundError');
          return new File([files.get(name) as Uint8Array<ArrayBuffer>], name, { lastModified: modified.get(name) });
        }
      };
    },
    async removeEntry(name) {
      files.delete(name);
      modified.delete(name);
    },
    async *values() {
      if (permission !== 'granted') throw new DOMException('no access', 'NotAllowedError');
      for (const name of subfolders) yield { kind: 'directory' as const, name };
      for (const name of [...files.keys()]) if (files.has(name)) yield { kind: 'file' as const, name };
    }
  };
  return {
    folder,
    files,
    asked,
    /** A file something outside the app put there (a sync tool, a cable), modified at `at`. */
    put(name: string, bytes: Uint8Array, at: number) {
      files.set(name, bytes);
      modified.set(name, at);
    },
    /** A folder inside the folder. */
    addSubfolder(name: string) {
      subfolders.add(name);
    },
    /** What the browser answers from now on, as a revoke or a grant in its settings would. */
    setPermission(next: Permission) {
      permission = next;
    }
  };
}
