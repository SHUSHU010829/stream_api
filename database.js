import pg from "pg";
import dotenv from "dotenv";

dotenv.config();

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error("Missing DATABASE_URL in environment variables");
}

// Postgres 的 int8 (bigint) 預設會被 pg 轉成字串，但舊的 supabase-js 回傳的是數字。
// 這裡的 id / count 都遠小於 Number.MAX_SAFE_INTEGER，轉回數字才能維持原本的 API 格式。
pg.types.setTypeParser(pg.types.builtins.INT8, (value) =>
  value === null ? null : Number(value)
);

const pool = new pg.Pool({
  connectionString,
  max: Number(process.env.PG_POOL_MAX ?? 5),
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
});

// Neon 的 compute 會 scale to zero，閒置連線被切斷時 pg 會從 pool 丟出 error；
// 沒有掛 listener 的話 Node 會直接 crash，所以這個 handler 不能拿掉。
pool.on("error", (error) => {
  console.error("[DB] idle client error:", error.message);
});

export async function query(text, params) {
  return pool.query(text, params);
}

/** 回傳所有資料列。 */
export async function queryRows(text, params) {
  const { rows } = await pool.query(text, params);
  return rows;
}

/** 回傳第一列，沒有就回傳 null（取代 supabase-js 的 maybeSingle()）。 */
export async function queryOne(text, params) {
  const { rows } = await pool.query(text, params);
  return rows[0] ?? null;
}

/** 回傳受影響的列數（取代 supabase-js 的 .select() 之後再數長度）。 */
export async function queryCount(text, params) {
  const { rowCount } = await pool.query(text, params);
  return rowCount;
}

/**
 * 在單一連線上跑一個交易，結束後一定會把連線還給 pool。
 * callback 收到的 client 必須用來跑交易內的每一句 SQL，不能混用 pool.query。
 */
export async function withTransaction(callback) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await callback(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackError) {
      console.error("[DB] rollback failed:", rollbackError.message);
    }
    throw error;
  } finally {
    client.release();
  }
}

/**
 * 把 { 欄位: 值 } 組成參數化的 SET 片段。
 * 欄位名稱無法參數化，所以只允許 allowedColumns 裡的名稱，擋掉 SQL injection。
 * 回傳 null 代表沒有任何可更新的欄位。
 */
export function buildUpdateSet(updates, allowedColumns, startIndex = 1) {
  const entries = Object.entries(updates).filter(
    ([, value]) => value !== undefined
  );

  for (const [column] of entries) {
    if (!allowedColumns.includes(column)) {
      throw new Error(`Column not allowed in update: ${column}`);
    }
  }

  if (entries.length === 0) return null;

  return {
    sql: entries
      .map(([column], index) => `${column} = $${startIndex + index}`)
      .join(", "),
    values: entries.map(([, value]) => value),
    nextIndex: startIndex + entries.length,
  };
}

export default pool;
