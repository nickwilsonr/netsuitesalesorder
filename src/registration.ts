import fs from 'fs';
import path from 'path';
import https from 'https';
import http from 'http';

interface Config {
  salesOrderServiceJwtTokenUrl: string;
  registrationUrl: string;
  salesOrderServiceClientId: string;
  salesOrderServiceClientSecret: string;

  netsuiteJwtTokenUrl: string;
  netsuiteClientId: string;
  netsuiteClientSecret: string;

  callbackUrl: string;
}

interface SubscriptionDto {
  CallbackUrl: string;
  JwtTokenUrl: string; // netsuite token URL that external should use
  ClientId: string; // netsuite client id
  ClientSecret: string; // netsuite client secret
}

// In-memory token cache and persistent token file
let registrationToken: string | null = null;
let registrationTokenExpiry: number | null = null; // unix seconds
const TOKEN_STORE_PATH = path.resolve(__dirname, 'registration-token.json');

export function getRegistrationToken(): string | null {
  if (registrationToken && registrationTokenExpiry) {
    const now = Math.floor(Date.now() / 1000);
    if (registrationTokenExpiry > now + 5) return registrationToken; // still valid
    // expired or about to expire
    return null;
  }
  return null;
}

// In-flight refresh promise to avoid duplicate token requests
let refreshPromise: Promise<string | null> | null = null;

/**
 * Ensure a valid registration token is available. If none exists or the token is expired
 * (within a small buffer), this will attempt to obtain a fresh token and persist it.
 * Returns the valid token or null on failure.
 */
export async function ensureRegistrationToken(forceRefresh = false): Promise<string | null> {
  // quick synchronous check first
  const current = getRegistrationToken();
  if (current && !forceRefresh) return current;

  if (refreshPromise) return refreshPromise; // return in-flight

  refreshPromise = (async () => {
    try {
      const cfg = readConfig();
      if (!cfg) return null;

      const token = await obtainToken(cfg);
      return token;
    } catch (e) {
      console.error('ensureRegistrationToken error', e);
      return null;
    } finally {
      // clear in-flight after completion
      refreshPromise = null;
    }
  })();

  return refreshPromise;
}

// Load any persisted token on module import
loadTokenStore();

function readConfig(): Config | null {
  try {
    const cfgPath = path.resolve(__dirname, 'config.json');
    const raw = fs.readFileSync(cfgPath, 'utf8');
    return JSON.parse(raw) as Config;
  } catch (err) {
    console.error('Failed to read config.json for registration', err);
    return null;
  }
}

function httpRequest(urlStr: string, opts: any, body?: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    try {
      const url = new URL(urlStr);
      const lib = url.protocol === 'https:' ? https : http;
      const requestOptions: any = {
        method: opts.method || 'GET',
        headers: opts.headers || {},
      };

      const req = lib.request(url, requestOptions, (res: any) => {
        let data = '';
        res.on('data', (chunk: any) => (data += chunk));
        res.on('end', () => resolve({ status: res.statusCode || 0, body: data }));
      });

      req.on('error', (e: any) => reject(e));
      if (body) req.write(body);
      req.end();
    } catch (e) {
      reject(e);
    }
  });
}

function writeTokenStore(token: string, expiresAtSec: number) {
  try {
    const obj = { access_token: token, expires_at: expiresAtSec };
    fs.writeFileSync(TOKEN_STORE_PATH, JSON.stringify(obj, null, 2), 'utf8');
  } catch (e) {
    console.error('Failed to write token store', e);
  }
}

function loadTokenStore(): void {
  try {
    if (!fs.existsSync(TOKEN_STORE_PATH)) return;
    const raw = fs.readFileSync(TOKEN_STORE_PATH, 'utf8');
    const obj = JSON.parse(raw) as { access_token?: string; expires_at?: number };
    if (obj && obj.access_token && obj.expires_at) {
      const now = Math.floor(Date.now() / 1000);
      if (obj.expires_at > now + 5) {
        registrationToken = obj.access_token;
        registrationTokenExpiry = obj.expires_at;
        console.log('Loaded registration token from disk (valid)');
      } else {
        // expired on disk - ignore
        console.log('Persisted registration token found but expired');
      }
    }
  } catch (e) {
    console.error('Failed to load token store', e);
  }
}

async function obtainToken(cfg: Config): Promise<string | null> {
  try {
    const clientId = process.env.SALES_ORDER_SERVICE_CLIENT_ID || cfg.salesOrderServiceClientId;
    const clientSecret = process.env.SALES_ORDER_SERVICE_CLIENT_SECRET || cfg.salesOrderServiceClientSecret;
    if (process.env.SALES_ORDER_SERVICE_CLIENT_ID || process.env.SALES_ORDER_SERVICE_CLIENT_SECRET) {
      console.log('Using SALES_ORDER_SERVICE_CLIENT_ID/SECRET from environment to obtain token');
    }

    const body = `grant_type=client_credentials&client_id=${encodeURIComponent(clientId)}&client_secret=${encodeURIComponent(clientSecret)}`;
      const res = await httpRequest(cfg.salesOrderServiceJwtTokenUrl, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }, body);
    if (res.status >= 200 && res.status < 300) {
      const json = JSON.parse(res.body);
      if (json && json.access_token) {
        // determine expiry: prefer expires_in, otherwise try to decode jwt exp
        let expiresAt: number | null = null;
        if (typeof json.expires_in === 'number') {
          expiresAt = Math.floor(Date.now() / 1000) + Number(json.expires_in) - 30; // buffer
        } else {
          // try decode JWT payload
          try {
            const parts = String(json.access_token).split('.');
            if (parts.length >= 2) {
              const payload = JSON.parse(Buffer.from(parts[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
              if (payload && payload.exp) expiresAt = Number(payload.exp);
            }
          } catch {
            // ignore
          }
        }

        // fall back to short-lived token if expiry unknown (1 minute)
        if (!expiresAt) expiresAt = Math.floor(Date.now() / 1000) + 60;

        registrationToken = String(json.access_token);
        registrationTokenExpiry = expiresAt;
        // persist to disk
        writeTokenStore(registrationToken, registrationTokenExpiry);
        return registrationToken;
      }
      console.error('Token response did not contain access_token', res.body);
      return null;
    }
    console.error('Failed to obtain token', res.status, res.body);
    return null;
  } catch (err) {
    console.error('Error obtaining token', err);
    return null;
  }
}

async function registerSubscription(cfg: Config, token: string): Promise<boolean> {
  try {
    const nsClientId = process.env.NETSUITE_CLIENT_ID || cfg.netsuiteClientId;
    const nsClientSecret = process.env.NETSUITE_CLIENT_SECRET || cfg.netsuiteClientSecret;
    if (process.env.NETSUITE_CLIENT_ID || process.env.NETSUITE_CLIENT_SECRET) {
      console.log('Using NETSUITE_CLIENT_ID/SECRET from environment when registering subscription');
    }

    const sub: SubscriptionDto = {
      CallbackUrl: cfg.callbackUrl,
      JwtTokenUrl: cfg.netsuiteJwtTokenUrl,
      ClientId: nsClientId,
      ClientSecret: nsClientSecret,
    };

    const res = await httpRequest(cfg.registrationUrl, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` } }, JSON.stringify(sub));
    if (res.status >= 200 && res.status < 300) {
      console.log('Subscription registered successfully');
      return true;
    }
    console.error('Failed to register subscription', res.status, res.body);
    return false;
  } catch (err) {
    console.error('Error registering subscription', err);
    return false;
  }
}

export async function startRegistration(): Promise<void> {
  // Allow local/test runs to skip remote registration by setting DISABLE_REGISTRATION=1 or true
  const disabled = process.env.DISABLE_REGISTRATION;
  if (disabled && (disabled === '1' || disabled.toLowerCase() === 'true')) {
    console.log('Registration disabled via DISABLE_REGISTRATION environment variable');
    return;
  }

  const cfg = readConfig();
  if (!cfg) return;

  const token = await obtainToken(cfg);
  if (!token) {
    console.error('Skipping subscription registration because token could not be obtained');
    return;
  }

  await registerSubscription(cfg, token);
}

// If this module is imported directly, start registration (restlet imports it)
startRegistration().catch((err) => console.error('Registration startup error', err));
