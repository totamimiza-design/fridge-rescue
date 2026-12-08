const path = require('path');

const VALID_PLACES = new Set(['fridge', 'freezer', 'pantry']);

function dateOffsetString(daysFromToday) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + daysFromToday);
  return d.toISOString().slice(0, 10);
}

function getSampleItems() {
  return [
    { name: 'Whole Milk', quantity: '1/2 carton', storage_place: 'fridge', expiry_date: dateOffsetString(-1) },
    { name: 'Baby Spinach', quantity: '150g bag', storage_place: 'fridge', expiry_date: dateOffsetString(0) },
    { name: 'Chicken Thighs', quantity: '500g pack', storage_place: 'fridge', expiry_date: dateOffsetString(1) },
    { name: 'Sourdough Bread', quantity: '4 slices', storage_place: 'pantry', expiry_date: dateOffsetString(2) },
    { name: 'Cherry Tomatoes', quantity: '1 punnet', storage_place: 'fridge', expiry_date: dateOffsetString(4) },
    { name: 'Cheddar Cheese', quantity: '200g block', storage_place: 'fridge', expiry_date: dateOffsetString(6) },
    { name: 'Frozen Peas', quantity: '400g bag', storage_place: 'freezer', expiry_date: dateOffsetString(45) },
    { name: 'Dried Spaghetti', quantity: '500g box', storage_place: 'pantry', expiry_date: dateOffsetString(180) }
  ];
}

let pgPool = null;
let sqliteDb = null;

function isUsingPostgres() {
  return Boolean(process.env.DATABASE_URL);
}

function getPgPool() {
  if (!pgPool) {
    const { Pool } = require('pg');
    const url = process.env.DATABASE_URL;
    const isLocal = url.includes('localhost') || url.includes('127.0.0.1');
    pgPool = new Pool({
      connectionString: url,
      ssl: isLocal || process.env.PGSSL === 'false' ? false : { rejectUnauthorized: false }
    });
  }
  return pgPool;
}

function getSqliteDb() {
  if (!sqliteDb) {
    let DatabaseSync;
    try {
      ({ DatabaseSync } = require('node:sqlite'));
    } catch {
      throw new Error(
        'DATABASE_URL is not set, and Node built-in sqlite requires Node 22.5+. Set DATABASE_URL to a PostgreSQL database or upgrade Node.'
      );
    }
    const dbPath = path.join(__dirname, 'fridge-rescue.db');
    sqliteDb = new DatabaseSync(dbPath);
  }
  return sqliteDb;
}

async function initDb() {
  if (isUsingPostgres()) {
    const pool = getPgPool();
    await pool.query(`
      CREATE TABLE IF NOT EXISTS items (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        quantity TEXT NOT NULL,
        storage_place TEXT NOT NULL CHECK (storage_place IN ('fridge', 'freezer', 'pantry')),
        expiry_date TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS app_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);

    const metaRes = await pool.query(`SELECT value FROM app_meta WHERE key = 'seeded'`);
    const countRes = await pool.query(`SELECT COUNT(*)::int AS count FROM items`);

    if (metaRes.rowCount === 0 && countRes.rows[0].count === 0) {
      for (const item of getSampleItems()) {
        await pool.query(
          `INSERT INTO items (name, quantity, storage_place, expiry_date) VALUES ($1, $2, $3, $4)`,
          [item.name, item.quantity, item.storage_place, item.expiry_date]
        );
      }
      await pool.query(
        `INSERT INTO app_meta (key, value) VALUES ('seeded', 'true') ON CONFLICT (key) DO NOTHING`
      );
    }
    return;
  }

  const db = getSqliteDb();
  db.exec(`
    CREATE TABLE IF NOT EXISTS items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      quantity TEXT NOT NULL,
      storage_place TEXT NOT NULL CHECK (storage_place IN ('fridge', 'freezer', 'pantry')),
      expiry_date TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS app_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);

  const meta = db.prepare(`SELECT value FROM app_meta WHERE key = 'seeded'`).get();
  const countRow = db.prepare(`SELECT COUNT(*) AS count FROM items`).get();

  if (!meta && countRow.count === 0) {
    const insert = db.prepare(
      `INSERT INTO items (name, quantity, storage_place, expiry_date) VALUES (?, ?, ?, ?)`
    );
    for (const item of getSampleItems()) {
      insert.run(item.name, item.quantity, item.storage_place, item.expiry_date);
    }
    db.prepare(`INSERT OR IGNORE INTO app_meta (key, value) VALUES ('seeded', 'true')`).run();
  }
}

async function listItems() {
  if (isUsingPostgres()) {
    const res = await getPgPool().query(
      `SELECT id, name, quantity, storage_place, expiry_date, created_at, updated_at
       FROM items
       ORDER BY expiry_date ASC, id ASC`
    );
    return res.rows;
  }
  return getSqliteDb()
    .prepare(
      `SELECT id, name, quantity, storage_place, expiry_date, created_at, updated_at
       FROM items
       ORDER BY expiry_date ASC, id ASC`
    )
    .all();
}

async function createItem({ name, quantity, storage_place, expiry_date }) {
  if (isUsingPostgres()) {
    const res = await getPgPool().query(
      `INSERT INTO items (name, quantity, storage_place, expiry_date)
       VALUES ($1, $2, $3, $4)
       RETURNING id, name, quantity, storage_place, expiry_date, created_at, updated_at`,
      [name, quantity, storage_place, expiry_date]
    );
    return res.rows[0];
  }
  const db = getSqliteDb();
  const result = db
    .prepare(`INSERT INTO items (name, quantity, storage_place, expiry_date) VALUES (?, ?, ?, ?)`)
    .run(name, quantity, storage_place, expiry_date);
  return db
    .prepare(
      `SELECT id, name, quantity, storage_place, expiry_date, created_at, updated_at FROM items WHERE id = ?`
    )
    .get(Number(result.lastInsertRowid));
}

async function updateItem(id, { name, quantity, storage_place, expiry_date }) {
  if (isUsingPostgres()) {
    const res = await getPgPool().query(
      `UPDATE items
       SET name = $1, quantity = $2, storage_place = $3, expiry_date = $4, updated_at = NOW()
       WHERE id = $5
       RETURNING id, name, quantity, storage_place, expiry_date, created_at, updated_at`,
      [name, quantity, storage_place, expiry_date, id]
    );
    return res.rows[0] || null;
  }
  const db = getSqliteDb();
  const result = db
    .prepare(
      `UPDATE items
       SET name = ?, quantity = ?, storage_place = ?, expiry_date = ?, updated_at = datetime('now')
       WHERE id = ?`
    )
    .run(name, quantity, storage_place, expiry_date, id);
  if (result.changes === 0) return null;
  return db
    .prepare(
      `SELECT id, name, quantity, storage_place, expiry_date, created_at, updated_at FROM items WHERE id = ?`
    )
    .get(id);
}

async function deleteItem(id) {
  if (isUsingPostgres()) {
    const res = await getPgPool().query(`DELETE FROM items WHERE id = $1`, [id]);
    return res.rowCount > 0;
  }
  const result = getSqliteDb().prepare(`DELETE FROM items WHERE id = ?`).run(id);
  return result.changes > 0;
}

module.exports = {
  VALID_PLACES,
  initDb,
  listItems,
  createItem,
  updateItem,
  deleteItem
};
