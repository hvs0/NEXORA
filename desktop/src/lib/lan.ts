// Typed wrappers for the offline LAN commands. Field names match the Rust serialisation (camelCase).
import { invoke } from '@tauri-apps/api/core';
import { percent } from './format';

export interface LanBindError {
  address: string;
  reason: string;
}

export interface LanStatus {
  running: boolean;
  port: number;
  deviceId: string;
  name: string;
  fingerprint: string;
  inbox: string;
  advertised: boolean;
  listening: string[];
  bindErrors: LanBindError[];
}

export interface PairingQr {
  payload: string;
  expiresInSeconds: number;
  addresses: string[];
}

export interface PendingPairing {
  requestId: string;
  deviceId: string;
  deviceName: string;
  requestedAt: number;
}

export interface PairedDevice {
  id: string;
  name: string;
  pairedAt: number;
  revoked: boolean;
}

/** Serialised from the Rust enum `TransferState`. */
export type IncomingState = 'pending' | 'active' | 'completed' | 'cancelled' | 'declined';

export interface IncomingFile {
  id: string;
  name: string;
  size: number;
  bytesReceived: number;
  savedAs: string | null;
}

export interface IncomingTransfer {
  id: string;
  deviceId: string;
  state: IncomingState;
  created: number;
  files: IncomingFile[];
}

export interface OfferFile {
  id: string;
  name: string;
  size: number;
}

export interface OfferSnapshot {
  id: string;
  deviceId: string;
  cancelled: boolean;
  files: OfferFile[];
}

export interface FirewallStatus {
  checked: boolean;
  ruleFound: boolean;
  detail: string;
}

export const lan = {
  status: () => invoke<LanStatus>('lan_status'),
  start: () => invoke<LanStatus>('lan_start'),
  stop: () => invoke<LanStatus>('lan_stop'),
  beginPairing: () => invoke<PairingQr>('lan_begin_pairing'),
  pendingPairings: () => invoke<PendingPairing[]>('lan_pending_pairings'),
  confirmPairing: (requestId: string) => invoke<string>('lan_confirm_pairing', { requestId }),
  declinePairing: (requestId: string) => invoke<void>('lan_decline_pairing', { requestId }),
  devices: () => invoke<PairedDevice[]>('lan_devices'),
  revokeDevice: (deviceId: string) => invoke<boolean>('lan_revoke_device', { deviceId }),
  transfers: () => invoke<IncomingTransfer[]>('lan_transfers'),
  decideTransfer: (transferId: string, accept: boolean) =>
    invoke<IncomingState>('lan_decide_transfer', { transferId, accept }),
  cancelTransfer: (transferId: string) => invoke<void>('lan_cancel_transfer', { transferId }),
  offers: () => invoke<OfferSnapshot[]>('lan_offers'),
  offerFiles: (deviceId: string, paths: string[]) => invoke<unknown>('lan_offer_files', { deviceId, paths }),
  cancelOffer: (offerId: string) => invoke<void>('lan_cancel_offer', { offerId }),
  firewallStatus: () => invoke<FirewallStatus>('lan_firewall_status'),
};

/** Plain-language text for a bind failure reason from the server. */
export function bindErrorText(reason: string): string {
  switch (reason) {
    case 'port_in_use':
      return 'Another program is using this port. Close it, then the server retries automatically.';
    case 'blocked_by_permission_or_firewall':
      return 'Windows blocked this port. Check Windows Firewall or security software, then the server retries.';
    case 'address_unavailable':
      return 'This network address is no longer available. The server stops using it.';
    default:
      return 'The server could not listen on this address. It retries automatically.';
  }
}

/** Short label for an incoming transfer state. */
export function stateLabel(state: IncomingState): string {
  switch (state) {
    case 'pending':
      return 'Waiting for your approval';
    case 'active':
      return 'Receiving';
    case 'completed':
      return 'Completed';
    case 'cancelled':
      return 'Cancelled';
    case 'declined':
      return 'Declined';
  }
}

/** Bytes received and total bytes across all files of a transfer. */
export function transferTotals(t: IncomingTransfer): { done: number; total: number; percent: number } {
  const done = t.files.reduce((sum, f) => sum + Math.min(f.bytesReceived, f.size), 0);
  const total = t.files.reduce((sum, f) => sum + f.size, 0);
  return { done, total, percent: percent(done, total) };
}

/** First 16 characters of the certificate fingerprint, for comparing with the phone's screen. */
export function shortFingerprint(fp: string): string {
  return fp.slice(0, 16).toUpperCase().replace(/(.{4})/g, '$1 ').trim();
}

/** The command a user with administrator rights runs to allow the LAN port on private networks. */
export const FIREWALL_COMMAND =
  'netsh advfirewall firewall add rule name="NEXORA LAN" dir=in action=allow protocol=TCP localport=47823 profile=private';
