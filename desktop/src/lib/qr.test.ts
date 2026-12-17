import QRCode from 'qrcode';
import { describe, expect, it } from 'vitest';
import { pairingPayload } from './pairing';

describe('pairing QR code', () => {
  it('encodes the pairing payload into a valid QR symbol', async () => {
    const token = 'A'.repeat(43);
    const svg = await QRCode.toString(pairingPayload(token), { type: 'svg', margin: 2 });
    expect(svg.startsWith('<?xml') || svg.includes('<svg')).toBe(true);
    // Version 2+ codes are needed for this payload length; the generator must not fall back to an error path.
    const { default: qrcodeCore } = await import('qrcode');
    const qr = qrcodeCore.create(pairingPayload(token), { errorCorrectionLevel: 'M' });
    expect(qr.modules.size).toBeGreaterThan(21);
  });
});
