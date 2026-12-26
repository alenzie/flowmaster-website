import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

// Pin = flowmastersuite docs/build/PACK-HUB/WEBSITE_SPEC.md, "Contract pin" (supabase/functions/_shared/pack-hub-contract.ts). Never update without the corresponding contract review.
const expected = '66f335861864139606108bd7dec90466c19d36ee496084b0bc67fbc68869ef04';
const root = new URL('../', import.meta.url);
const actual = createHash('sha256').update(readFileSync(new URL('src/data/pack-hub-contract.ts', root))).digest('hex');
const policy = JSON.parse(readFileSync(new URL('src/data/pack-hub-policy.json', root), 'utf8'));
const complete = ['name', 'postalAddress', 'email', 'phone', 'registrationNumber', 'registrationDate'].every(key => {
  const value = policy.dmcaAgent?.[key];
  return typeof value === 'string' && value.trim() !== '' && !value.includes('{{OWNER:');
});
console.log(`Pack hub policy build guard: ${complete ? 'complete; API readiness still required' : 'forces hub closed (policy_incomplete)'}.`);
if (actual !== expected) {
  console.error(`Pack hub contract mismatch.\nExpected: ${expected}\nActual:   ${actual}`);
  process.exitCode = 1;
} else console.log(`Pack hub contract pin OK: ${actual}`);
