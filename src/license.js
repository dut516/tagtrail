// Pro license via Polar license keys (same scheme as our browser extensions).
// State lives in VS Code globalState; the only network call is to Polar, after the user enters a key.
'use strict';

const { POLAR_API, POLAR_ORG_ID, POLAR_BENEFIT_ID, LICENSE_GRACE_DAYS, LICENSE_RECHECK_DAYS } = require('./config');

class LicenseError extends Error {
  constructor(code, message) { super(message || code); this.code = code; }
}

const KEY = 'tagtrail.license';

function isConfigured() {
  return !POLAR_BENEFIT_ID.startsWith('REPLACE_');
}

async function post(path, body, fetchImpl = fetch) {
  let res;
  try {
    res = await fetchImpl(`${POLAR_API}/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ organization_id: POLAR_ORG_ID, ...body }),
    });
  } catch {
    throw new LicenseError('network');
  }
  let data = null;
  try { data = await res.json(); } catch { /* empty */ }
  if (res.ok) return data;
  if (res.status === 404) throw new LicenseError('invalid');
  if (res.status === 403 && /limit/i.test(JSON.stringify(data))) throw new LicenseError('limit');
  if (res.status === 403) throw new LicenseError('revoked');
  throw new LicenseError('server');
}

function licenseActive(lic, now = Date.now()) {
  if (!lic || lic.status !== 'granted') return false;
  if (lic.expiresAt && Date.parse(lic.expiresAt) < now) return false;
  return now - (lic.checkedAt || 0) < LICENSE_GRACE_DAYS * 86_400_000;
}

function makeLicense(state, { fetchImpl, label } = {}) {
  const get = () => state.get(KEY) || null;
  const set = (v) => state.update(KEY, v);
  return {
    get,
    async isPro() {
      let lic = get();
      if (lic && Date.now() - (lic.checkedAt || 0) > LICENSE_RECHECK_DAYS * 86_400_000) lic = await this.revalidate();
      return licenseActive(lic);
    },
    async activate(rawKey) {
      const key = String(rawKey || '').trim();
      if (!key) throw new LicenseError('invalid');
      const check = await post('validate', { key, benefit_id: POLAR_BENEFIT_ID }, fetchImpl);
      if (check?.benefit_id && check.benefit_id !== POLAR_BENEFIT_ID) throw new LicenseError('wrong_product');
      const act = await post('activate', { key, label: label || 'VS Code' }, fetchImpl);
      const lk = act?.license_key || {};
      if (lk.benefit_id && lk.benefit_id !== POLAR_BENEFIT_ID) throw new LicenseError('wrong_product');
      const lic = { key, activationId: act?.id, status: lk.status || 'granted', expiresAt: lk.expires_at || null, checkedAt: Date.now() };
      await set(lic);
      return lic;
    },
    async revalidate() {
      const lic = get();
      if (!lic) return null;
      try {
        const v = await post('validate', { key: lic.key, activation_id: lic.activationId, benefit_id: POLAR_BENEFIT_ID }, fetchImpl);
        const next = { ...lic, status: v?.status || 'granted', expiresAt: v?.expires_at || null, checkedAt: Date.now() };
        await set(next);
        return next;
      } catch (err) {
        if (err.code === 'invalid' || err.code === 'revoked') {
          const next = { ...lic, status: 'revoked', checkedAt: Date.now() };
          await set(next);
          return next;
        }
        return lic; // offline: grace period applies
      }
    },
    async deactivate() {
      const lic = get();
      if (lic?.activationId) {
        try { await post('deactivate', { key: lic.key, activation_id: lic.activationId }, fetchImpl); } catch { /* still remove locally */ }
      }
      await set(undefined);
    },
  };
}

module.exports = { makeLicense, licenseActive, isConfigured, LicenseError };
