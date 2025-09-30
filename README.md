# NetSuite RESTlet TypeScript Scaffold

This scaffold creates a small TypeScript project for authoring NetSuite RESTlets (SuiteScript 2.x) and bundling them with Rollup into AMD format compatible with NetSuite.

Quick start

1. Install dependencies:

```powershell
npm install
```

2. Build:

```powershell
npm run build
```

3. Watch for changes during development:

```powershell
npm run watch
```

Deployment

Upload the generated `dist/restlet.js` to the File Cabinet and attach it to a RESTlet script record in NetSuite. Ensure the script type is set to SuiteScript 2.x (or 2.1+ as appropriate).

Notes

- This scaffold targets ES5 output (per SuiteScript compatibility) and bundles to AMD format.
- Replace placeholder types with the official NetSuite TypeScript definitions if you have access to them.

Demo note

- For the purposes of this demo the `salesOrderServiceJwtTokenUrl` in `src/config.json` is being used as a mock of NetSuite's token endpoint. In a real implementation the `netsuiteJwtTokenUrl` should point to NetSuite's actual token endpoint and the `netsuiteClientId`/`netsuiteClientSecret` should be used by the external service to obtain tokens when calling back to this RESTlet.

Environment variables

When running the project (or in production), prefer setting the following environment variables instead of placing secrets in `config.json`:

- `SALES_ORDER_SERVICE_CLIENT_ID` (optional) - overrides `salesOrderServiceClientId` from config.json
- `SALES_ORDER_SERVICE_CLIENT_SECRET` - overrides `salesOrderServiceClientSecret` from config.json
- `NETSUITE_CLIENT_ID` (optional) - overrides `netsuiteClientId` from config.json when registering the subscription
- `NETSUITE_CLIENT_SECRET` - overrides `netsuiteClientSecret` from config.json when registering the subscription

The registration startup will log when it picks up values from the environment.

Run locally (development & testing)
----------------------------------

This project includes a small Express-based local server and a test runner to exercise the RESTlet in a Node.js environment using `ts-node`.

Start the local server (recommended)

1. Install dependencies (if you haven't already):

```powershell
npm install
```

2. Start the local server which mounts the RESTlet at `POST /restlet/post`:

```powershell
node -r ts-node/register ./test/local-server.ts
```

3. The server will print the listening URL, e.g.:

```
Local RESTlet server listening at http://localhost:3000/restlet/post
```

Enabling transient errors (every other POST returns 503)

To test retry or resilience behavior, you can enable a test-only toggle which makes the RESTlet return a transient 503 every other request. Start the server with the `TEST_TRANSIENT_ERRORS` environment variable set to `1` or `true`:

```powershell
#$env:TEST_TRANSIENT_ERRORS = '1'  # set in your current PowerShell session, then run the server
$env:TEST_TRANSIENT_ERRORS='1'; node -r ts-node/register ./test/local-server.ts
```

Behavior:
- First POST -> normal processing (201)
- Second POST -> 503 { message: "Transient test error (eventId=...)", eventId: "..." }
- Third POST -> normal processing, etc.

Quick test with curl (PowerShell)

Create a sample request body (replace ids with valid GUIDs and order ids):

```powershell
$body = @'
{
	"Id": "00000000-0000-0000-0000-000000000000",
	"Payload": { "OrderId": "ORD-1001" },
	"Method": "Create",
	"Timestamp": "2025-09-29T12:00:00Z"
}
'@

# Send two requests to observe alternating 201 / 503 responses
curl -X POST http://localhost:3000/restlet/post -H "Content-Type: application/json" -H "Authorization: Bearer dummy.jwt.token" -d $body -UseBasicParsing
curl -X POST http://localhost:3000/restlet/post -H "Content-Type: application/json" -H "Authorization: Bearer dummy.jwt.token" -d $body -UseBasicParsing
```

Notes
- The local server will attempt to load a persisted registration token from `src/registration-token.json` if present. The project also attempts to register a subscription at startup unless `DISABLE_REGISTRATION=1` is set.
- `test/local-runner.ts` can be used to invoke the `post` handler directly (without starting the Express server) for faster, in-process tests:

```powershell
npm run test:local
```

If you want, I can add a small automated test script under `test/` that posts several times and prints the responses (useful for CI or repeatable local checks).

Configuration
-------------

The project reads a `src/config.json` file at runtime for local testing. For production you should supply secrets via environment variables instead of committing them to source control. Below are the keys the project expects and example values (taken from the current `src/config.json` in this repository):

```json
{
	"salesOrderServiceJwtTokenUrl": "http://localhost:5000/v1/Token/client",
	"registrationUrl": "http://localhost:5000/v1/Subscriptions",
	"salesOrderServiceClientId": "your-client-id-here",
	"salesOrderServiceClientSecret": "your-client-secret-here",
	"netsuiteJwtTokenUrl": "http://localhost:5000/v1/Token/client",
	"netsuiteClientId": "your-client-id-here",
	"netsuiteClientSecret": "your-client-secret-here",
	"callbackUrl": "http://localhost:3000/restlet/post",
	"orderServicePatchUrl": "http://localhost:5000/v1/orders"
}
```

Key descriptions
- `salesOrderServiceJwtTokenUrl`: Token endpoint used to obtain a token for the external sales order service (used during registration/token obtain flows in this demo).
- `registrationUrl`: URL used to POST subscription registration (the service that will call back to this RESTlet).
- `salesOrderServiceClientId` / `salesOrderServiceClientSecret`: Client credentials used to obtain the token from `salesOrderServiceJwtTokenUrl`. Prefer setting these via environment variables `SALES_ORDER_SERVICE_CLIENT_ID` and `SALES_ORDER_SERVICE_CLIENT_SECRET`.
- `netsuiteJwtTokenUrl`: Token endpoint that the external service should use to obtain NetSuite tokens (used only for demo/registration data).
- `netsuiteClientId` / `netsuiteClientSecret`: NetSuite credentials passed to the external service when registering the callback. Prefer using `NETSUITE_CLIENT_ID` and `NETSUITE_CLIENT_SECRET` env vars instead of committing secrets.
- `callbackUrl`: The publicly-reachable callback URL where this RESTlet listens (used when registering the subscription). For local testing this defaults to `http://localhost:3000/restlet/post`.
- `orderServicePatchUrl`: Base URL for the order service PATCH endpoint; the RESTlet will PATCH `${orderServicePatchUrl}/{orderId}` when configured.

Security note: Do not commit real secrets to `src/config.json` in a real project. Use environment variables or a secrets manager.
