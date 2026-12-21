/**
 * The client certificate the scripts share, kept in `.probe/`.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { ClientCredential, fetchSamsungUuid, mintSelfSignedCredential } from '../lib/protocol';

export const STORE = join(process.cwd(), '.probe');

/** The stored certificate, or a new one: the first run reads the UUID from Samsung (no account). */
export async function credential(): Promise<ClientCredential> {
  const file = join(STORE, 'credential.json');
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as ClientCredential;
  } catch {
    console.log('Reading the UUID from Samsung (one time, no account)...');
    const uuid = await fetchSamsungUuid();
    const minted = await mintSelfSignedCredential(uuid);
    mkdirSync(STORE, { recursive: true });
    writeFileSync(file, JSON.stringify(minted), { mode: 0o600 });
    return minted;
  }
}

export function flag(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index > 0 ? process.argv[index + 1] : undefined;
}
