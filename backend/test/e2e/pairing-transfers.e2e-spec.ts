import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createHash, randomBytes, randomUUID } from 'crypto';
import request from 'supertest';

// Must be set before the app module is created. Points at the dedicated test database only.
const TEST_DB =
  process.env.TEST_DATABASE_URL || 'postgresql://nexora:nexora@127.0.0.1:5432/nexora_test?schema=public';
process.env.DATABASE_URL = TEST_DB;
process.env.JWT_ACCESS_SECRET = process.env.JWT_ACCESS_SECRET || 'test-secret-test-secret-test-secret-123456';
process.env.CORS_ORIGINS = 'http://localhost:3000';
process.env.TRANSFER_STORAGE_DIR = `${require('os').tmpdir()}/nexora-e2e-${randomUUID()}`;
process.env.TRANSFER_STALE_SECONDS = '300';
// Every test runs from 127.0.0.1, so per-IP throttles would trip across tests. Throttling is
// not what these tests cover; it is still on in production (see app.module.ts).
process.env.RATE_LIMIT_ENABLED = 'false';

// Imported after env is set so the config validator sees the test values.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { AppModule } = require('../../src/app.module');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { AllExceptionsFilter } = require('../../src/common/filters/all-exceptions.filter');

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const PASSWORD = 'Correct-Horse-9battery';

describe('Pairing and file transfer (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;

  before(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    app.setGlobalPrefix('api/v1', { exclude: ['healthz', 'readyz'] });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();
    http = app.getHttpServer();
  });

  after(async () => {
    await app?.close();
  });

  async function registerUser(): Promise<string> {
    const email = `e2e-${randomUUID()}@example.com`;
    const res = await request(http)
      .post('/api/v1/auth/register')
      .send({ email, password: PASSWORD, displayName: 'E2E User' })
      .expect(201);
    return res.body.accessToken as string;
  }

  async function pair(jwt: string, name: string, platform: 'ANDROID' | 'WINDOWS') {
    const token = await request(http)
      .post('/api/v1/pairing/tokens')
      .set('Authorization', `Bearer ${jwt}`)
      .expect(201);
    const res = await request(http)
      .post('/api/v1/pairing/complete')
      .send({ token: token.body.token, name, platform })
      .expect(201);
    return { clientId: res.body.clientId as string, auth: `Client ${res.body.credential as string}` };
  }

  function createTransfer(sender: string, receiverClientId: string, files: Array<{ name: string; data: Buffer; sha?: string }>): request.Test {
    return request(http)
      .post('/api/v1/transfers')
      .set('Authorization', sender)
      .send({
        receiverClientId,
        files: files.map((f) => ({
          name: f.name,
          mimeType: 'application/octet-stream',
          sizeBytes: f.data.length,
          sha256: f.sha ?? sha(f.data),
        })),
      });
  }

  function putChunk(auth: string, sessionId: string, fileId: string, offset: number, data: Buffer): request.Test {
    return request(http)
      .put(`/api/v1/transfers/${sessionId}/files/${fileId}/chunks?offset=${offset}`)
      .set('Authorization', auth)
      .set('Content-Type', 'application/octet-stream')
      .send(data);
  }

  it('pairs a phone and a laptop with a single-use token', async () => {
    const jwt = await registerUser();
    const token = await request(http).post('/api/v1/pairing/tokens').set('Authorization', `Bearer ${jwt}`).expect(201);
    assert.match(token.body.token, /^[A-Za-z0-9_-]{32,}$/);
    const payload = JSON.parse(token.body.payload);
    assert.equal(payload.v, 1);
    assert.equal(payload.app, 'nexora');
    assert.equal(payload.token, token.body.token);

    await request(http)
      .post('/api/v1/pairing/complete')
      .send({ token: token.body.token, name: 'Pixel', platform: 'ANDROID' })
      .expect(201);
    // Replay of the same token must fail.
    await request(http)
      .post('/api/v1/pairing/complete')
      .send({ token: token.body.token, name: 'Attacker', platform: 'ANDROID' })
      .expect(400);
  });

  it('rejects missing, malformed and wrong client credentials', async () => {
    await request(http).get('/api/v1/transfers').expect(401);
    await request(http).get('/api/v1/transfers').set('Authorization', 'Client not-a-valid-credential').expect(401);
    const jwt = await registerUser();
    const phone = await pair(jwt, 'Pixel', 'ANDROID');
    const tampered = phone.auth.slice(0, -2) + (phone.auth.endsWith('A') ? 'B' : 'A');
    await request(http).get('/api/v1/transfers').set('Authorization', tampered).expect(401);
  });

  it('transfers a multi-file photo from phone to laptop with verified checksums', async () => {
    const jwt = await registerUser();
    const phone = await pair(jwt, 'Pixel', 'ANDROID');
    const laptop = await pair(jwt, 'ThinkPad', 'WINDOWS');

    const photo = randomBytes(300_000);
    const note = Buffer.from('hello from the phone');
    const created = await createTransfer(phone.auth, laptop.clientId, [
      { name: '../../secret/photo.jpg', data: photo },
      { name: 'note.txt', data: note },
    ]).expect(201);

    const session = created.body;
    assert.equal(session.status, 'QUEUED');
    assert.equal(session.files[0].name, 'photo.jpg'); // traversal stripped
    const [f1, f2] = session.files;

    // Two chunks for the photo; a repeated offset must be rejected, not silently appended.
    await putChunk(phone.auth, session.id, f1.id, 0, photo.subarray(0, 200_000)).expect(200);
    const dup = await putChunk(phone.auth, session.id, f1.id, 0, photo.subarray(0, 200_000)).expect(409);
    assert.match(dup.body.message, /Offset mismatch/);
    const offset = await request(http)
      .get(`/api/v1/transfers/${session.id}/files/${f1.id}/offset`)
      .set('Authorization', phone.auth)
      .expect(200);
    assert.equal(offset.body.bytesReceived, '200000');
    const last = await putChunk(phone.auth, session.id, f1.id, 200_000, photo.subarray(200_000)).expect(200);
    // The final chunk completes the file: the checksum matches, so the file is verified and COMPLETED.
    assert.equal(last.body.fileStatus, 'COMPLETED');

    const second = await putChunk(phone.auth, session.id, f2.id, 0, note).expect(200);
    assert.equal(second.body.session.status, 'COMPLETED');
    assert.equal(second.body.session.files.every((f: { status: string }) => f.status === 'COMPLETED'), true);

    // Receiver downloads and the bytes match exactly.
    const download = await request(http)
      .get(`/api/v1/transfers/${session.id}/files/${f1.id}/content`)
      .set('Authorization', laptop.auth)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    assert.equal(sha(download.body as Buffer), sha(photo));

    // Ranged download for resumable transfers.
    const ranged = await request(http)
      .get(`/api/v1/transfers/${session.id}/files/${f1.id}/content`)
      .set('Authorization', laptop.auth)
      .set('Range', 'bytes=0-99')
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(206);
    assert.equal((ranged.body as Buffer).length, 100);
    assert.equal(ranged.headers['content-range'], `bytes 0-99/${photo.length}`);

    // Only the receiver may download; the sender gets 403.
    await request(http)
      .get(`/api/v1/transfers/${session.id}/files/${f1.id}/content`)
      .set('Authorization', phone.auth)
      .expect(403);
  });

  it('fails a transfer whose checksum does not match', async () => {
    const jwt = await registerUser();
    const phone = await pair(jwt, 'Pixel', 'ANDROID');
    const laptop = await pair(jwt, 'ThinkPad', 'WINDOWS');
    const data = randomBytes(5_000);
    const created = await createTransfer(phone.auth, laptop.clientId, [
      { name: 'bad.bin', data, sha: '0'.repeat(64) },
    ]).expect(201);
    const res = await putChunk(phone.auth, created.body.id, created.body.files[0].id, 0, data).expect(200);
    assert.equal(res.body.fileStatus, 'FAILED');
    assert.equal(res.body.session.status, 'FAILED');
    assert.equal(res.body.session.failureReason, 'Checksum mismatch');
  });

  it('pauses, blocks chunks while paused, and resumes', async () => {
    const jwt = await registerUser();
    const phone = await pair(jwt, 'Pixel', 'ANDROID');
    const laptop = await pair(jwt, 'ThinkPad', 'WINDOWS');
    const data = randomBytes(1_000);
    const created = await createTransfer(phone.auth, laptop.clientId, [{ name: 'video.mp4', data }]).expect(201);
    const id = created.body.id;
    const fileId = created.body.files[0].id;

    await request(http).post(`/api/v1/transfers/${id}/pause`).set('Authorization', phone.auth).expect(200);
    await putChunk(phone.auth, id, fileId, 0, data).expect(409);
    const resumed = await request(http).post(`/api/v1/transfers/${id}/resume`).set('Authorization', phone.auth).expect(200);
    assert.equal(resumed.body.status, 'QUEUED');
    await putChunk(phone.auth, id, fileId, 0, data).expect(200);
  });

  it('cancels a transfer and removes partial content', async () => {
    const jwt = await registerUser();
    const phone = await pair(jwt, 'Pixel', 'ANDROID');
    const laptop = await pair(jwt, 'ThinkPad', 'WINDOWS');
    const data = randomBytes(2_000);
    const created = await createTransfer(phone.auth, laptop.clientId, [{ name: 'a.bin', data }]).expect(201);
    await putChunk(phone.auth, created.body.id, created.body.files[0].id, 0, data.subarray(0, 1_000)).expect(200);
    const cancelled = await request(http).post(`/api/v1/transfers/${created.body.id}/cancel`).set('Authorization', laptop.auth).expect(200);
    assert.equal(cancelled.body.status, 'CANCELLED');
    await putChunk(phone.auth, created.body.id, created.body.files[0].id, 1_000, data.subarray(1_000)).expect(409);
  });

  it('rejects chunks above the 8 MiB cap', async () => {
    const jwt = await registerUser();
    const phone = await pair(jwt, 'Pixel', 'ANDROID');
    const laptop = await pair(jwt, 'ThinkPad', 'WINDOWS');
    const data = randomBytes(9 * 1024 * 1024);
    const created = await createTransfer(phone.auth, laptop.clientId, [{ name: 'big.mov', data }]).expect(201);
    await putChunk(phone.auth, created.body.id, created.body.files[0].id, 0, data).expect(413);
  });

  it('hides other users transfers and clients (404, not 403)', async () => {
    const alice = await registerUser();
    const bob = await registerUser();
    const phone = await pair(alice, 'Alice Pixel', 'ANDROID');
    const laptop = await pair(alice, 'Alice PC', 'WINDOWS');
    const bobPhone = await pair(bob, 'Bob Pixel', 'ANDROID');
    const created = await createTransfer(phone.auth, laptop.clientId, [{ name: 'x.txt', data: Buffer.from('x') }]).expect(201);

    await request(http).get(`/api/v1/transfers/${created.body.id}`).set('Authorization', bobPhone.auth).expect(404);
    // Bob cannot send to Alice's laptop either.
    await createTransfer(bobPhone.auth, laptop.clientId, [{ name: 'y.txt', data: Buffer.from('y') }]).expect(404);
  });

  it('revokes a client: its credential stops working and its active transfers are cancelled', async () => {
    const jwt = await registerUser();
    const phone = await pair(jwt, 'Pixel', 'ANDROID');
    const laptop = await pair(jwt, 'ThinkPad', 'WINDOWS');
    const created = await createTransfer(phone.auth, laptop.clientId, [{ name: 'z.txt', data: Buffer.from('z') }]).expect(201);

    await request(http).delete(`/api/v1/clients/${laptop.clientId}`).set('Authorization', `Bearer ${jwt}`).expect(200);
    await request(http).get(`/api/v1/transfers/${created.body.id}`).set('Authorization', laptop.auth).expect(401);
    const after = await request(http).get(`/api/v1/transfers/${created.body.id}`).set('Authorization', phone.auth).expect(200);
    assert.equal(after.body.status, 'CANCELLED');
    assert.equal(after.body.failureReason, 'Client revoked');
  });

  describe('user-scoped transfers (/me/transfers)', () => {
    it('lets a signed-in user list their own transfers with a normal login token', async () => {
      const jwt = await registerUser();
      const phone = await pair(jwt, 'Pixel', 'ANDROID');
      const laptop = await pair(jwt, 'ThinkPad', 'WINDOWS');
      const created = await createTransfer(phone.auth, laptop.clientId, [{ name: 'mine.txt', data: Buffer.from('mine') }]).expect(201);

      const res = await request(http)
        .get('/api/v1/me/transfers?page=1&limit=20')
        .set('Authorization', `Bearer ${jwt}`)
        .expect(200);
      assert.equal(res.body.total, 1);
      assert.equal(res.body.items[0].id, created.body.id);
      assert.equal(res.body.items[0].files[0].name, 'mine.txt');
    });

    it('returns a single own transfer by id', async () => {
      const jwt = await registerUser();
      const phone = await pair(jwt, 'Pixel', 'ANDROID');
      const laptop = await pair(jwt, 'ThinkPad', 'WINDOWS');
      const created = await createTransfer(phone.auth, laptop.clientId, [{ name: 'one.txt', data: Buffer.from('1') }]).expect(201);
      const res = await request(http)
        .get(`/api/v1/me/transfers/${created.body.id}`)
        .set('Authorization', `Bearer ${jwt}`)
        .expect(200);
      assert.equal(res.body.id, created.body.id);
    });

    it('rejects unauthenticated requests with 401', async () => {
      await request(http).get('/api/v1/me/transfers').expect(401);
      await request(http).get(`/api/v1/me/transfers/${randomUUID()}`).expect(401);
    });

    it('rejects a paired-client credential on the user route (401)', async () => {
      const jwt = await registerUser();
      const phone = await pair(jwt, 'Pixel', 'ANDROID');
      await request(http).get('/api/v1/me/transfers').set('Authorization', phone.auth).expect(401);
    });

    it('keeps the client route closed to user tokens (401), so the user route is the only JWT path', async () => {
      const jwt = await registerUser();
      await request(http).get('/api/v1/transfers').set('Authorization', `Bearer ${jwt}`).expect(401);
    });

    it('isolates users: another account never sees or opens a transfer it does not own', async () => {
      const alice = await registerUser();
      const bob = await registerUser();
      const phone = await pair(alice, 'Alice Pixel', 'ANDROID');
      const laptop = await pair(alice, 'Alice PC', 'WINDOWS');
      const created = await createTransfer(phone.auth, laptop.clientId, [{ name: 'private.txt', data: Buffer.from('p') }]).expect(201);

      const list = await request(http).get('/api/v1/me/transfers').set('Authorization', `Bearer ${bob}`).expect(200);
      assert.equal(list.body.total, 0);
      assert.deepEqual(list.body.items, []);

      await request(http)
        .get(`/api/v1/me/transfers/${created.body.id}`)
        .set('Authorization', `Bearer ${bob}`)
        .expect(404);
    });

    it('rejects a malformed transfer id with 400', async () => {
      const jwt = await registerUser();
      await request(http).get('/api/v1/me/transfers/not-a-uuid').set('Authorization', `Bearer ${jwt}`).expect(400);
    });
  });
});
