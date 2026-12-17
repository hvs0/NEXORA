// Typed wrappers around Tauri commands. Secrets never cross this boundary; only the non-secret client id does.
import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';

export type AuthKind = 'none' | 'user' | 'client';

export interface ApiResponse {
  status: number;
  body: unknown;
}

export interface Settings {
  apiBaseUrl: string;
  backgroundMode: boolean;
}

export interface FileDigest {
  sha256: string;
  size: number;
}

export interface TransferProgress {
  transferId: string;
  fileId: string;
  bytesDone: number;
  total: number;
}

export type UploadOutcome = { outcome: 'Finished' } | { outcome: 'Stopped'; status: string };

export const native = {
  getSettings: () => invoke<Settings>('get_settings'),
  saveSettings: (apiBaseUrl: string, backgroundMode: boolean) =>
    invoke<Settings>('save_settings', { apiBaseUrl, backgroundMode }),
  sessionStoreRefresh: (token: string) => invoke<void>('session_store_refresh', { token }),
  sessionLoadRefresh: () => invoke<string | null>('session_load_refresh'),
  sessionClearRefresh: () => invoke<void>('session_clear_refresh'),
  clientIdentity: () => invoke<string | null>('client_identity'),
  clientClearCredential: () => invoke<void>('client_clear_credential'),
  clientRegisterThisPc: (token: string, name: string) =>
    invoke<{ clientId: string }>('client_register_this_pc', { token, name }),
  apiCall: (method: string, path: string, auth: AuthKind, userToken: string | null, body?: unknown) =>
    invoke<ApiResponse>('api_call', { method, path, auth, userToken, body: body ?? null }),
  hashFile: (path: string) => invoke<FileDigest>('hash_file', { path }),
  uploadFile: (transferId: string, fileId: string, path: string, size: number) =>
    invoke<UploadOutcome>('upload_file', { transferId, fileId, path, size }),
  downloadFile: (args: {
    transferId: string;
    fileId: string;
    name: string;
    size: number;
    sha256: string;
    destDir: string;
  }) => invoke<string>('download_file', args),
  onProgress: (handler: (p: TransferProgress) => void): Promise<UnlistenFn> =>
    listen<TransferProgress>('transfer-progress', (e) => handler(e.payload)),
};
