import { Pool } from "pg";
import { config } from "../config/index.js";
import { createLogger } from "../config/logger.js";

const logger = createLogger({ module: "audit-log" });

const pool = new Pool({
  connectionString: config.postgresUrl,
  max: 10,
});

export async function initAuditLog(): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS audit_log (
      id SERIAL PRIMARY KEY,
      actor TEXT NOT NULL,
      action TEXT NOT NULL,
      resource TEXT NOT NULL,
      details JSONB,
      ip_address TEXT,
      user_agent TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
  await pool.query(
    `CREATE INDEX IF NOT EXISTS idx_audit_actor_action ON audit_log(actor, action)`,
  );
  await pool.query(
    `CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log(created_at)`,
  );
  logger.info("Audit log initialized");
}

export async function recordAuditLog(params: {
  actor: string
  action: string
  resource: string
  details?: Record<string, unknown>
  ipAddress?: string
  userAgent?: string
}): Promise<void> {
  await pool.query(
    `INSERT INTO audit_log (actor, action, resource, details, ip_address, user_agent)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      params.actor,
      params.action,
      params.resource,
      params.details ? JSON.stringify(params.details) : null,
      params.ipAddress || null,
      params.userAgent || null,
    ],
  );
  logger.debug({ actor: params.actor, action: params.action, resource: params.resource }, 'Audit log recorded');
}
