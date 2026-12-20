import crypto from 'crypto';

export const hashObj = (obj: { [key: string]: any }) => {
  const json = JSON.stringify(obj, Object.keys(obj).sort());
  const hash = crypto.createHash('sha256').update(json).digest('hex');
  return hash;
};

const isEmptyConfigValue = (value: unknown) =>
  value === undefined ||
  value === null ||
  (typeof value === 'string' && value.trim() === '');

/**
 * Hashes a model provider config in a canonical shape: fields with an empty
 * value are left out, so an unset optional field hashes the same whether it
 * is missing (env-based providers) or saved as an empty string (providers
 * created from the UI).
 */
export const hashProviderConfig = (config: { [key: string]: any }) => {
  const normalized: { [key: string]: any } = {};

  for (const [key, value] of Object.entries(config)) {
    if (!isEmptyConfigValue(value)) normalized[key] = value;
  }

  return hashObj(normalized);
};
