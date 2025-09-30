// Initialize OpenTelemetry Node SDK if available at runtime.
// This file uses runtime `require()` to avoid build-time dependency on OpenTelemetry packages.

declare const require: any;

let sdk: any = null;
try {
  const { NodeSDK } = require('@opentelemetry/sdk-node');
  const { ConsoleSpanExporter, SimpleSpanProcessor } = require('@opentelemetry/sdk-trace-node');
  const { Resource } = require('@opentelemetry/resources');
  const { SemanticResourceAttributes } = require('@opentelemetry/semantic-conventions');

  const exporter = new ConsoleSpanExporter();
  const sdkInstance = new NodeSDK({
    spanProcessor: new SimpleSpanProcessor(exporter),
    resource: new Resource({
      [SemanticResourceAttributes.SERVICE_NAME]: 'netsuite-restlet'
    })
  });

  sdkInstance
    .start()
    .then(() => {
      console.log('OpenTelemetry SDK started');
    })
    .catch((err: any) => {
      console.error('Error starting OpenTelemetry SDK', err);
    });

  sdk = sdkInstance;
} catch (e) {
  // OpenTelemetry packages not installed or failed to load; fall back to no-op.
  // Keep sdk null so callers can detect absence.
  // console.info('OpenTelemetry SDK not available, continuing without instrumentation');
}

export default sdk;
