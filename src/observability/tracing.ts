import { NodeSDK } from '@opentelemetry/sdk-node'
import { getNodeAutoInstrumentations } from '@opentelemetry/auto-instrumentations-node'
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http'
import { trace } from '@opentelemetry/api'
import { config } from '../config/index.js'
import { createLogger } from '../config/logger.js'

const logger = createLogger({ module: 'opentelemetry' })

let sdk: NodeSDK | null = null

export function initTracing(): void {
  if (sdk) {
    return
  }

  try {
    const exporter = new OTLPTraceExporter({
      url: process.env.OTEL_EXPORTER_OTLP_ENDPOINT || 'http://localhost:4318/v1/traces',
      headers: {},
    })

    sdk = new NodeSDK({
      traceExporter: exporter,
      instrumentations: [getNodeAutoInstrumentations()],
      serviceName: 'pulse',
    })

    sdk.start()
    logger.info('OpenTelemetry tracing initialized')
  } catch (err) {
    logger.warn({ err: (err as Error).message }, 'OpenTelemetry initialization failed, tracing disabled')
  }
}

export function getTracer(name: string) {
  return trace.getTracer(name)
}

export function shutdownTracing(): Promise<void> {
  if (sdk) {
    return sdk.shutdown()
  }
  return Promise.resolve()
}

export function instrumentWebSocket(ws: any, connectionId: string): void {
  if (!config.otelEnabled) {
    return
  }

  const tracer = getTracer('pulse.websocket')

  const originalSend = ws.send.bind(ws)
  ws.send = function (data: string | Buffer) {
    const span = tracer.startSpan('ws.send', {
      attributes: {
        'ws.connection_id': connectionId,
        'ws.message_type': 'outbound',
        'ws.payload_size': Buffer.isBuffer(data) ? data.length : Buffer.byteLength(data),
      },
    })

    try {
      const result = originalSend(data)
      span.setAttribute('ws.success', true)
      span.end()
      return result
    } catch (err) {
      span.setAttribute('ws.success', false)
      span.setAttribute('error.message', (err as Error).message)
      span.end()
      throw err
    }
  }

  ws.on('message', (data: string | Buffer) => {
    const span = tracer.startSpan('ws.receive', {
      attributes: {
        'ws.connection_id': connectionId,
        'ws.message_type': 'inbound',
        'ws.payload_size': Buffer.isBuffer(data) ? data.length : Buffer.byteLength(data),
      },
    })
    span.end()
  })
}
