/**
 * OCF ownership transfer: the payload builders, the OwnerPSK derivation, the
 * two halves of the authenticated sequence (certificate session, then
 * OwnerPSK session) over a scripted session, and the precondition refusals.
 * No device and no socket are involved — the DTLS session is a fake that
 * records the ordered reads and writes. Transfer against a real appliance
 * cannot be exercised in this environment.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  MFGCERT_LABEL,
  OWNER_PSK_LENGTH,
  OwnershipPreconditionError,
  assertCanTakeOwnership,
  claimOverSession,
  completeOverSession,
  deriveOwnerPsk,
  finalizeDoxmPayload,
  ownerAclPayload,
  ownerCredPayload,
  selectOxmPayload,
  setOwnerPayload,
  toRfnopPayload,
  toRfproPayload,
  uuidBytes,
} from '../lib/protocol/otm';
import type { SecureOcf } from '../lib/protocol/otm';

const OWNER = '11111111-2222-3333-4444-555555555555';
const DEVICE = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';

/** Records the ordered calls; `exportKey` returns deterministic bytes. */
class FakeSession implements SecureOcf {
  calls: Array<{ op: 'read' | 'write'; href: string; value?: unknown }> = [];
  exported: Array<{ label: string; seed: string; length: number }> = [];
  constructor(private readonly reads: Record<string, unknown>) {}

  async read(href: string): Promise<unknown> {
    this.calls.push({ op: 'read', href });
    return this.reads[href];
  }

  async write(href: string, value: unknown): Promise<unknown> {
    this.calls.push({ op: 'write', href, value });
    return {};
  }

  exportKey(label: string, seed: Buffer, length: number): Buffer {
    this.exported.push({ label, seed: seed.toString('hex'), length });
    // A stand-in for the PRF: a stable hash of the inputs, right length.
    const out = Buffer.alloc(length);
    for (let i = 0; i < length; i += 1) out[i] = (seed[i % seed.length] ^ label.charCodeAt(i % label.length) ^ i) & 0xff;
    return out;
  }
}

test('uuidBytes turns a UUID into its 16 raw bytes', () => {
  assert.deepEqual(
    [...uuidBytes(OWNER)],
    [0x11, 0x11, 0x11, 0x11, 0x22, 0x22, 0x33, 0x33, 0x44, 0x44, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55],
  );
  assert.equal(uuidBytes(OWNER).length, 16);
  assert.throws(() => uuidBytes('not-a-uuid'));
});

test('the payload builders match the OCF wire shapes', () => {
  assert.deepEqual(selectOxmPayload(), { oxmsel: 2 });
  assert.deepEqual(setOwnerPayload(OWNER), { devowneruuid: OWNER });
  assert.deepEqual(ownerCredPayload(OWNER), {
    creds: [
      {
        credid: 1,
        subjectuuid: OWNER,
        credtype: 1,
        privatedata: { encoding: 'oic.sec.encoding.raw', data: '' },
      },
    ],
    rowneruuid: OWNER,
  });
  assert.deepEqual(ownerAclPayload(OWNER), {
    aclist2: [
      {
        aceid: 1,
        subject: { uuid: OWNER },
        resources: [{ href: '*', if: ['*'], rt: ['*'], wc: '*' }],
        permission: 31,
      },
    ],
    rowneruuid: OWNER,
  });
  assert.deepEqual(finalizeDoxmPayload(OWNER), { owned: true, rowneruuid: OWNER });
  assert.deepEqual(toRfproPayload(), { dos: { s: 2 }, tm: 0 });
  assert.deepEqual(toRfnopPayload(), { dos: { s: 3 } });
  // The owner credential must never carry key bytes on the wire.
  assert.equal(ownerCredPayload(OWNER).creds[0].privatedata.data, '');
});

test('deriveOwnerPsk uses the method label and owner++device seed', () => {
  const session = new FakeSession({});
  const key = deriveOwnerPsk(session, OWNER, DEVICE);
  assert.equal(key.length, OWNER_PSK_LENGTH);
  assert.equal(session.exported.length, 1);
  assert.equal(session.exported[0].label, MFGCERT_LABEL);
  assert.equal(session.exported[0].length, OWNER_PSK_LENGTH);
  assert.equal(session.exported[0].seed, uuidBytes(OWNER).toString('hex') + uuidBytes(DEVICE).toString('hex'));
  // Deterministic: the same inputs give the same key.
  assert.ok(deriveOwnerPsk(new FakeSession({}), OWNER, DEVICE).equals(key));
});

test('claimOverSession claims ownership and stops after the owner credential', async () => {
  const session = new FakeSession({
    '/oic/sec/pstat': { om: 4 },
    '/oic/sec/doxm': { deviceuuid: DEVICE },
  });
  const result = await claimOverSession(session, OWNER);

  assert.equal(result.deviceUuid, DEVICE);
  assert.equal(result.pskKey, deriveOwnerPsk(new FakeSession({}), OWNER, DEVICE).toString('hex'));

  // Nothing past the credential runs on the certificate session: the ACL,
  // `owned` and the dos transitions wait for the OwnerPSK session.
  assert.deepEqual(
    session.calls.map((call) => `${call.op} ${call.href}`),
    [
      'read /oic/sec/pstat',
      'write /oic/sec/pstat', // operation mode
      'write /oic/sec/doxm', // devowneruuid
      'read /oic/sec/doxm', // deviceuuid
      'write /oic/sec/cred', // owner credential
    ],
  );

  const writes = session.calls.filter((call) => call.op === 'write');
  assert.deepEqual(writes[0].value, { om: 4 });
  assert.deepEqual(writes[1].value, setOwnerPayload(OWNER));
  assert.deepEqual(writes[2].value, ownerCredPayload(OWNER));
});

test('claimOverSession derives the key before it writes the credential', async () => {
  const session = new FakeSession({ '/oic/sec/pstat': { om: 4 }, '/oic/sec/doxm': { deviceuuid: DEVICE } });
  let exportedAtCredWrite = -1;
  const write = session.write.bind(session);
  session.write = async (href: string, value: unknown) => {
    if (href === '/oic/sec/cred') exportedAtCredWrite = session.exported.length;
    return write(href, value);
  };
  await claimOverSession(session, OWNER);
  assert.equal(exportedAtCredWrite, 1);
});

test('claimOverSession skips the operation-mode write when pstat has none', async () => {
  const session = new FakeSession({ '/oic/sec/pstat': {}, '/oic/sec/doxm': { deviceuuid: DEVICE } });
  await claimOverSession(session, OWNER);
  assert.ok(!session.calls.some((call) => call.op === 'write' && call.href === '/oic/sec/pstat'));
});

test('claimOverSession stops if a write is rejected', async () => {
  const session = new FakeSession({ '/oic/sec/pstat': { om: 4 }, '/oic/sec/doxm': { deviceuuid: DEVICE } });
  session.write = async (href: string) => {
    session.calls.push({ op: 'write', href });
    if (href === '/oic/sec/doxm') throw new Error('4.03 forbidden');
    return {};
  };
  await assert.rejects(claimOverSession(session, OWNER), /forbidden/);
  // It never reached the credential write, and derived no key.
  assert.ok(!session.calls.some((call) => call.href === '/oic/sec/cred'));
  assert.equal(session.exported.length, 0);
});

test('completeOverSession finishes the transfer in the OCF order', async () => {
  const session = new FakeSession({});
  await completeOverSession(session, OWNER);
  assert.deepEqual(
    session.calls.map((call) => `${call.op} ${call.href}`),
    [
      'write /oic/sec/acl2', // owner ACL
      'write /oic/sec/doxm', // owned
      'write /oic/sec/pstat', // RFPRO
      'write /oic/sec/pstat', // RFNOP
    ],
  );
  assert.deepEqual(
    session.calls.map((call) => call.value),
    [ownerAclPayload(OWNER), finalizeDoxmPayload(OWNER), toRfproPayload(), toRfnopPayload()],
  );
  // The key comes from the certificate session, never from this one.
  assert.equal(session.exported.length, 0);
});

test('completeOverSession does not mark the device owned if the ACL is refused', async () => {
  const session = new FakeSession({});
  session.write = async (href: string) => {
    session.calls.push({ op: 'write', href });
    if (href === '/oic/sec/acl2') throw new Error('4.01 unauthorized');
    return {};
  };
  await assert.rejects(completeOverSession(session, OWNER), /unauthorized/);
  assert.ok(!session.calls.some((call) => call.href === '/oic/sec/doxm'));
});

test('assertCanTakeOwnership refuses an owned appliance', () => {
  assert.throws(
    () => assertCanTakeOwnership({ owned: true, oxms: [2] }),
    (error: OwnershipPreconditionError) => error.reason === 'owned',
  );
});

test('assertCanTakeOwnership refuses one without manufacturer-certificate OTM', () => {
  assert.throws(
    () => assertCanTakeOwnership({ owned: false, oxms: [0, 1] }),
    (error: OwnershipPreconditionError) => error.reason === 'no_mfgcert',
  );
});

test('assertCanTakeOwnership accepts an unowned mfgcert appliance', () => {
  assert.doesNotThrow(() => assertCanTakeOwnership({ owned: false, oxms: [2, 65282] }));
});
