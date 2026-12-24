import config from '../data/backend.json';

export const isSet = (value: string) => value.trim().length > 0 && !value.startsWith('PLACEHOLDER_');
export const apiReady = isSet(config.publishableKey);
export const signInReady = apiReady && isSet(config.workosClientId) && isSet(config.workosAuthDomain);
export const stripePortalLoginUrl = (() => {
  if (!isSet(config.stripePortalLoginUrl)) return null;
  try { return new URL(config.stripePortalLoginUrl).protocol === 'https:' ? config.stripePortalLoginUrl : null; }
  catch { return null; }
})();
export const functionUrl = (name: string) => `${config.apiUrl}/functions/v1/${name}`;
export { config };
