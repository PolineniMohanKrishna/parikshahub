import { getInfraPool } from './pg-pool';

let clockInitialized = false;

async function ensureClockTable() {
  if (clockInitialized) return;
  const pool = getInfraPool();
  const client = await pool.connect();
  try {
    await client.query(`SELECT pg_advisory_lock(8123401);`);
    await client.query(`CREATE SCHEMA IF NOT EXISTS infra;`);
    await client.query(`
      CREATE TABLE IF NOT EXISTS infra.system_clock (
        id INT PRIMARY KEY DEFAULT 1,
        mode TEXT NOT NULL DEFAULT 'REAL',
        frozen_at TIMESTAMPTZ,
        offset_ms BIGINT NOT NULL DEFAULT 0,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await client.query(`
      INSERT INTO infra.system_clock (id, mode, offset_ms)
      VALUES (1, 'REAL', 0)
      ON CONFLICT (id) DO NOTHING;
    `);
    clockInitialized = true;
  } finally {
    await client.query(`SELECT pg_advisory_unlock(8123401);`).catch(() => {});
    client.release();
  }
}

export interface ClockState {
  mode: 'REAL' | 'FROZEN' | 'OFFSET';
  now: string;
  frozenAt: string | null;
  offsetMs: number;
}

export async function now(): Promise<Date> {
  await ensureClockTable();
  const pool = getInfraPool();
  const res = await pool.query(
    `SELECT mode, frozen_at, offset_ms FROM infra.system_clock WHERE id = 1`
  );
  const row = res.rows[0];
  if (!row || row.mode === 'REAL') {
    return new Date();
  }
  if (row.mode === 'FROZEN' && row.frozen_at) {
    return new Date(row.frozen_at);
  }
  return new Date(Date.now() + Number(row.offset_ms || 0));
}

export async function setFrozenClock(isoDate: string): Promise<ClockState> {
  await ensureClockTable();
  const target = new Date(isoDate);
  if (Number.isNaN(target.getTime())) {
    throw new Error(`Invalid ISO date for clock: ${isoDate}`);
  }
  const pool = getInfraPool();
  await pool.query(
    `UPDATE infra.system_clock
     SET mode = 'FROZEN', frozen_at = $1, offset_ms = 0, updated_at = NOW()
     WHERE id = 1`,
    [target.toISOString()]
  );
  return getClockState();
}

export async function advanceClock(ms: number): Promise<ClockState> {
  await ensureClockTable();
  const current = await now();
  const next = new Date(current.getTime() + ms);
  const pool = getInfraPool();
  const res = await pool.query(`SELECT mode FROM infra.system_clock WHERE id = 1`);
  const mode = res.rows[0]?.mode || 'REAL';
  if (mode === 'FROZEN') {
    await pool.query(
      `UPDATE infra.system_clock SET frozen_at = $1, updated_at = NOW() WHERE id = 1`,
      [next.toISOString()]
    );
  } else {
    const offset = next.getTime() - Date.now();
    await pool.query(
      `UPDATE infra.system_clock SET mode = 'OFFSET', frozen_at = NULL, offset_ms = $1, updated_at = NOW() WHERE id = 1`,
      [offset]
    );
  }
  return getClockState();
}

export async function resetClock(): Promise<ClockState> {
  await ensureClockTable();
  const pool = getInfraPool();
  await pool.query(
    `UPDATE infra.system_clock SET mode = 'REAL', frozen_at = NULL, offset_ms = 0, updated_at = NOW() WHERE id = 1`
  );
  return getClockState();
}

export async function getClockState(): Promise<ClockState> {
  await ensureClockTable();
  const pool = getInfraPool();
  const res = await pool.query(`SELECT mode, frozen_at, offset_ms FROM infra.system_clock WHERE id = 1`);
  const row = res.rows[0];
  const effectiveNow = await now();
  return {
    mode: row.mode,
    now: effectiveNow.toISOString(),
    frozenAt: row.frozen_at ? new Date(row.frozen_at).toISOString() : null,
    offsetMs: Number(row.offset_ms || 0),
  };
}
