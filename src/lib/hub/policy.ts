import policy from '../../data/pack-hub-policy.json';

/** Bundled policy data: an API response cannot bypass unfinished owner policy fields. */
export function hubPolicyComplete(): boolean {
  return ['name', 'postalAddress', 'email', 'phone', 'registrationNumber', 'registrationDate'].every(key => {
    const value = policy.dmcaAgent[key as keyof typeof policy.dmcaAgent];
    return typeof value === 'string' && value.trim() !== '' && !value.includes('{{OWNER:');
  });
}
