/**
 * OCF ownership transfer: the payload builders, the OwnerPSK derivation, the
 * authenticated sequence over a scripted session, and the precondition
 * refusals. No device and no socket are involved — the DTLS session is a fake
 * that records the ordered reads and writes. Transfer against a real
 * appliance cannot be exercised in this environment.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  MFGCERT_LABEL,
  OWNER_PSK_LENGTH,
  OwnershipPreconditionError,
  assertCanTakeOwnership,
  deriveOwnerPsk,
  finalizeDoxmPayload,
  ownerAclPayload,
  ownerCredPayload,
  provisionOverSession,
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

test('provisionOverSession runs the sequence in the OCF order', async () => {
  const session = new FakeSession({
    '/oic/sec/pstat': { om: 4 },
    '/oic/sec/doxm': { deviceuuid: DEVICE },
  });
  const result = await provisionOverSession(session, OWNER);

  assert.equal(result.deviceUuid, DEVICE);
  assert.equal(result.pskKey, deriveOwnerPsk(new FakeSession({}), OWNER, DEVICE).toString('hex'));

  assert.deepEqual(
    session.calls.map((call) => `${call.op} ${call.href}`),
    [
      'read /oic/sec/pstat',
      'write /oic/sec/pstat', // operation mode
      'write /oic/sec/doxm', // claim ownership
      'read /oic/sec/doxm', // device uuid
      'write /oic/sec/cred', // owner credential
      'write /oic/sec/acl2', // owner ACL
      'write /oic/sec/doxm', // owned
      'write /oic/sec/pstat', // RFPRO
      'write /oic/sec/pstat', // RFNOP
    ],
  );

  const writes = session.calls.filter((call) => call.op === 'write');
  assert.deepEqual(writes[0].value, { om: 4 });
  assert.deepEqual(writes[1].value, setOwnerPayload(OWNER));
  assert.deepEqual(writes[2].value, ownerCredPayload(OWNER));
  assert.deepEqual(writes[3].value, ownerAclPayload(OWNER));
  assert.deepEqual(writes[4].value, finalizeDoxmPayload(OWNER));
  assert.deepEqual(writes[5].value, toRfproPayload());
  assert.deepEqual(writes[6].value, toRfnopPayload());
});

test('provisionOverSession skips the operation-mode write when pstat has none', async () => {
  const session = new FakeSession({ '/oic/sec/pstat': {}, '/oic/sec/doxm': { deviceuuid: DEVICE } });
  await provisionOverSession(session, OWNER);
  const pstatWrites = session.calls.filter((call) => call.op === 'write' && call.href === '/oic/sec/pstat');
  // Only the two dos transitions, no operation-mode echo.
  assert.deepEqual(pstatWrites.map((call) => call.value), [toRfproPayload(), toRfnopPayload()]);
});

test('provisionOverSession stops if a write is rejected', async () => {
  const session = new FakeSession({ '/oic/sec/pstat': { om: 4 }, '/oic/sec/doxm': { deviceuuid: DEVICE } });
  session.write = async (href: string) => {
    session.calls.push({ op: 'write', href });
    if (href === '/oic/sec/cred') throw new Error('4.03 forbidden');
    return {};
  };
  await assert.rejects(provisionOverSession(session, OWNER), /forbidden/);
  // It never reached the ACL write or the dos transitions.
  assert.ok(!session.calls.some((call) => call.href === '/oic/sec/acl2'));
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
