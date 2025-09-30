/**
 * Example NetSuite RESTlet in TypeScript
 * Exports an object with post handler for SuiteScript 2.x
 */

import { OrderEventDto, isOrderEventDto } from './types/order-event.dto';
import { getRegistrationToken, ensureRegistrationToken } from './registration';
// Initialize OpenTelemetry SDK (optional). This will start the SDK when the module loads.
try {
  require('./otel');
} catch {
  // ignore if otel can't be loaded in this environment
}

// Start remote subscription registration (will attempt to obtain token and register callback)
try {
  require('./registration');
} catch {
  // ignore registration errors at import time
}

// Try to load OpenTelemetry API at runtime; fall back to console logging when unavailable.
declare const require: any;
let otelApi: any = null;
let tracer: any = null;
try {
  otelApi = require('@opentelemetry/api');
  tracer = otelApi.trace.getTracer('netsuite-restlet');
} catch {
  otelApi = null;
  tracer = null;
}

// When running the local server, prefer console logging instead of using the tracer
const useConsoleLogging = (process && (process.env && process.env.LOCAL_SERVER === '1')) || false;

interface Request {
  params?: Record<string, string>;
  body?: any;
  headers?: Record<string, string | undefined>;
}

interface Response {
  status: number;
  body: any;
}

// Basic base64url decode
function base64UrlDecode(input: string): string {
  // replace URL-safe characters
  input = input.replace(/-/g, '+').replace(/_/g, '/');
  // pad with '='
  const pad = input.length % 4;
  if (pad === 2) input += '==';
  else if (pad === 3) input += '=';
  else if (pad !== 0) return '';
  try {
    return Buffer.from(input, 'base64').toString('utf8');
  } catch {
    return '';
  }
}

function isValidJwt(token: string): boolean {
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  const payloadJson = base64UrlDecode(parts[1]);
  if (!payloadJson) return false;
  try {
    const payload = JSON.parse(payloadJson);
    if (payload && typeof payload === 'object') {
      if ('exp' in payload) {
        const exp = Number(payload.exp);
        if (!isFinite(exp)) return false;
        const now = Math.floor(Date.now() / 1000);
        if (exp < now) return false; // expired
      }
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

// Transient error test toggle: when enabled via env var, every other POST will return 503
const TEST_TRANSIENT_ERRORS = !!(process && process.env && (process.env.TEST_TRANSIENT_ERRORS === '1' || process.env.TEST_TRANSIENT_ERRORS === 'true'));
// simple in-memory counter for test-only transient errors. Process-lifetime only.
let transientErrorCounter = 0;

const post = async (request: Request) => {
  const span = !useConsoleLogging && tracer ? tracer.startSpan('RESTlet POST') : null;
  if (!span && useConsoleLogging) console.log('LOCAL_SERVER: using console logging for RESTlet POST');

  try {
    const body = request.body;

    // Check Authorization header for Bearer token
    const authHeader = request.headers && (request.headers['authorization'] || request.headers['Authorization']);
    if (!authHeader || typeof authHeader !== 'string') {
      const msg = 'Missing Authorization header';
      if (span) span.addEvent(msg);
      else console.warn(msg);
      return { status: 401, body: { message: msg } } as Response;
    }

    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (!match) {
      const msg = 'Invalid Authorization header format';
      if (span) span.addEvent(msg);
      if (span && otelApi) span.setStatus({ code: otelApi.SpanStatusCode.ERROR, message: msg });
      else console.warn(msg);
      return { status: 401, body: { message: msg } } as Response;
    }

    const token = match[1];
    // Extract token payload for additional span attributes (do not verify signature here)
    let tokenPayload: any = null;
    try {
      const p = base64UrlDecode(token.split('.')[1] || '');
      tokenPayload = p ? JSON.parse(p) : null;
    } catch {
      tokenPayload = null;
    }

    if (!useConsoleLogging && span && tokenPayload) {
      if (tokenPayload.exp) span.setAttribute('token.exp', Number(tokenPayload.exp));
      if (tokenPayload.sub) span.setAttribute('token.sub', String(tokenPayload.sub));
    }

    if (!isValidJwt(token)) {
      const msg = 'Invalid or expired token';
      if (span) span.addEvent(msg);
      if (span && otelApi) span.setStatus({ code: otelApi.SpanStatusCode.ERROR, message: msg });
      else console.warn(msg);
      return { status: 401, body: { message: msg } } as Response;
    }

    if (!isOrderEventDto(body)) {
      const msg = 'Invalid OrderEventDto payload';
      if (!useConsoleLogging && span) span.addEvent(msg);
      if (!useConsoleLogging && span && otelApi) span.setStatus({ code: otelApi.SpanStatusCode.ERROR, message: msg });
      else console.warn(msg);
      return { status: 400, body: { message: msg } } as Response;
    }

    const dto: OrderEventDto = body;

    // If this is a PATCH event, ignore it and return success without processing.
    if (dto && typeof dto.Method === 'string' && dto.Method.toUpperCase() === 'PATCH') {
      const msg = 'Patch event ignored by RESTlet (no processing performed)';
      if (span) {
        span.addEvent('Patch event ignored');
        if (otelApi) span.setStatus({ code: otelApi.SpanStatusCode.OK, message: msg });
      } else console.log(msg);
      return { status: 200, body: { message: msg } } as Response;
    }

    // Add attributes/events to the span
    if (useConsoleLogging) {
      console.log(`OrderEvent validated: Id=${dto.Id}, Method=${dto.Method}, Timestamp=${dto.Timestamp}`);
      console.log('auth.present=true', 'token.present=', !!token);
    } else if (span) {
      span.setAttribute('order.id', dto.Id);
      span.setAttribute('order.method', dto.Method);
      // auth and token attributes
      span.setAttribute('auth.present', true);
      span.setAttribute('token.present', !!token);
      // registration token (persisted) - presence helps link requests to the registered subscription
      try {
        let regToken = getRegistrationToken();
        if (!regToken) {
          // attempt to refresh synchronously (await) so we can annotate the span with presence
          try {
            regToken = await ensureRegistrationToken();
          } catch {
            regToken = null;
          }
        }
        span.setAttribute('registration.token.present', !!regToken);
        if (regToken) {
          try {
            const parts = regToken.split('.');
            if (parts.length >= 2) {
              const p = base64UrlDecode(parts[1]);
              if (p) {
                const j = JSON.parse(p);
                if (j && j.sub) span.setAttribute('registration.token.sub', String(j.sub));
              }
            }
          } catch {
            // ignore
          }
        }
      } catch (e) {
        // ignore
      }
      if (tokenPayload && tokenPayload.exp) span.setAttribute('token.exp', Number(tokenPayload.exp));
      // client info if available
      const clientIp = request.headers && (request.headers['x-forwarded-for'] || request.headers['X-Forwarded-For'] || request.headers['x-real-ip'] || request.headers['X-Real-Ip']);
      if (clientIp) span.setAttribute('client.ip', String(clientIp));
      span.addEvent('OrderEvent validated', { timestamp: dto.Timestamp });
    } else {
      console.log(`OrderEvent validated: Id=${dto.Id}, Method=${dto.Method}, Timestamp=${dto.Timestamp}`);
    }

    // If the test toggle is enabled, return a transient 503 every other request.
    if (TEST_TRANSIENT_ERRORS) {
        transientErrorCounter += 1;
        const shouldFail = transientErrorCounter % 2 === 0; // fail on 2nd, 4th, ... calls
        if (shouldFail) {
            const eventId = dto && dto.Id ? String(dto.Id) : undefined;
            const msg = eventId ? `Transient test error (eventId=${eventId})` : 'Transient test error';
            if (span) {
              span.addEvent('Transient test error', eventId ? { 'event.id': eventId } : undefined);
              if (otelApi) span.setStatus({ code: otelApi.SpanStatusCode.ERROR, message: msg });
            } else console.warn(msg);
            return { status: 503, body: { message: msg, eventId } } as Response;
        }
    }

    // Attempt to PATCH the order service to mark the order as Approved using the registration token.
    try {
      // Read config.json to get the orderServicePatchUrl
      const cfgPath = require('path').resolve(__dirname, 'config.json');
      let cfg: any = null;
      try {
        cfg = JSON.parse(require('fs').readFileSync(cfgPath, 'utf8'));
      } catch (e) {
        cfg = null;
      }

      if (cfg && cfg.orderServicePatchUrl) {
        const orderServiceBase = String(cfg.orderServicePatchUrl).replace(/\/$/, '');
        // Use the actual order id from the payload (Payload.OrderId), not the event Id
        const orderId = dto && dto.Payload && dto.Payload.OrderId ? String(dto.Payload.OrderId) : undefined;
        if (orderId) {
          // Ensure we have a registration token
          let regToken = getRegistrationToken();
          if (!regToken) {
            try {
              regToken = await ensureRegistrationToken();
            } catch {
              regToken = null;
            }
          }

          if (regToken) {
            const patchUrl = `${orderServiceBase}/${encodeURIComponent(orderId)}`;
            const patchBody = JSON.stringify({ status: 'Approved', ErpRef: 'ERP-12345' });
            try {
              // Use a simple http/https request similar to registration.httpRequest
              const { http, https } = require('node:http');
            } catch {
              // node:http import might not be resolvable in this environment; fall back to require('http') / require('https')
            }
            const urlObj = new URL(patchUrl);
            const lib = urlObj.protocol === 'https:' ? require('https') : require('http');
            const reqOpts: any = {
              method: 'PATCH',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${regToken}`,
                'Content-Length': Buffer.byteLength(patchBody, 'utf8'),
              },
            };

            // Fire-and-forget but log the result; we'll await the request so we can log outcome
            await new Promise<void>((resolve) => {
              try {
                const req = lib.request(patchUrl, reqOpts, (res: any) => {
                  let data = '';
                  res.on('data', (chunk: any) => (data += chunk));
                  res.on('end', () => {
                    const msg = `Order PATCH ${patchUrl} -> ${res.statusCode}`;
                    if (span) span.addEvent(msg, { 'order.patch.status': res.statusCode });
                    else console.log(msg);
                    resolve();
                  });
                });
                req.on('error', (e: any) => {
                  const msg = `Order PATCH error: ${String(e)}`;
                  if (span) span.addEvent(msg);
                  else console.error(msg);
                  resolve();
                });
                req.write(patchBody);
                req.end();
              } catch (e) {
                const msg = `Order PATCH exception: ${String(e)}`;
                if (span) span.addEvent(msg);
                else console.error(msg);
                resolve();
              }
            });
          } else {
            const msg = 'No registration token available; skipping order PATCH';
            if (span) span.addEvent(msg);
            else console.warn(msg);
          }
        }
      }
    } catch (e) {
      const msg = `Error while attempting order PATCH: ${String(e)}`;
      if (span) span.addEvent(msg);
      else console.error(msg);
    }

    const response = {
      status: 201,
      body: {
        message: 'OrderEvent received',
        Id: dto.Id,
        Method: dto.Method,
        Timestamp: dto.Timestamp
      }
    } as Response;

    if (useConsoleLogging) {
      console.log('OrderEvent processed');
    } else if (span) {
      span.addEvent('OrderEvent processed');
      if (otelApi) span.setStatus({ code: otelApi.SpanStatusCode.OK });
    } else console.log('OrderEvent processed');

    return response;
  } catch (err) {
    // Capture exceptions in span and set error status
    if (span) {
      try {
        span.recordException(err as Error);
        if (otelApi) span.setStatus({ code: otelApi.SpanStatusCode.ERROR, message: String(err) });
      } catch {
        // ignore
      }
    }
    console.error('Unhandled error in POST handler', err);
    return { status: 500, body: { message: 'Internal Server Error' } } as Response;
  } finally {
    if (span) span.end();
  }
};

export default { post };
