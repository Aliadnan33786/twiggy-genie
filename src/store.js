import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import {postgresPartners,sqlitePartners} from './partner-storage.js';

const hashPassword = promisify(scrypt);
export const cities = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Pune', 'Chennai'];
export const cityCoordinates = Object.freeze({
  Bengaluru: [12.9716, 77.5946], Mumbai: [19.076, 72.8777], Delhi: [28.6139, 77.209],
  Hyderabad: [17.385, 78.4867], Pune: [18.5204, 73.8567], Chennai: [13.0827, 80.2707]
});
export const SESSION_MS = 7 * 24 * 60 * 60 * 1000;
const EVAL_SESSION_MS = 24 * 60 * 60 * 1000;
export class StoreError extends Error {
  constructor(status,message) { super(message); this.name='StoreError'; this.status=status; }
}
const invalidInput = message => new StoreError(400,message);
const invalidCredentials = () => new StoreError(401,'Invalid email or password.');
const dietAliases = new Map([
  ['veg','veg'],['vegetarian','veg'],['jain','jain'],['egg','eggetarian'],['eggetarian','eggetarian'],
  ['ovo_vegetarian','eggetarian'],['non_veg','nonveg'],['nonveg','nonveg'],['nonvegetarian','nonveg'],
  ['non_vegetarian','nonveg']
]);
const normalizeKey = x => String(x ?? '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
const allergenAliases = new Map([
  ['peanuts','peanut'],['groundnut','peanut'],['groundnuts','peanut'],['moongphali','peanut'],
  ['mungfali','peanut'],['tree_nuts','tree_nut'],['nuts','tree_nut'],['nut','tree_nut'],
  ['cashew','tree_nut'],['cashews','tree_nut'],['almond','tree_nut'],['almonds','tree_nut'],
  ['pistachio','tree_nut'],['pistachios','tree_nut'],['walnut','tree_nut'],['walnuts','tree_nut'],
  ['milk','dairy'],['lactose','dairy'],['eggs','egg'],['soya','soy'],['wheat','gluten'],
  ['shrimp','shellfish'],['prawn','shellfish'],['prawns','shellfish'],['crab','shellfish']
]);
export function normalizeDiet(value) { return dietAliases.get(normalizeKey(value)) ?? null; }
export function normalizeAllergen(value) {
  const key = normalizeKey(value);
  return allergenAliases.get(key) ?? key;
}
export function normalizeAllergens(value) {
  if (!Array.isArray(value) || value.length > 25 || value.some(x => typeof x !== 'string' || x.length > 80 || !normalizeAllergen(x))) {
    throw invalidInput('Allergens must be a list of names.');
  }
  // "Nuts" is ambiguous: exclude peanuts as well as tree nuts.
  return [...new Set(value.flatMap(x => ['nut','nuts'].includes(normalizeKey(x)) ? ['peanut','tree_nut'] : [normalizeAllergen(x)]))];
}
export function normalizeCity(value) {
  const key = normalizeKey(value);
  return key === 'bangalore' ? 'Bengaluru' : cities.find(city => normalizeKey(city) === key);
}
export function normalizeProfile(profile = {}) {
  if (!profile || typeof profile !== 'object' || Array.isArray(profile)) throw invalidInput('Profile must be an object.');
  const city = normalizeCity(profile.city);
  if (!city) throw invalidInput('Please choose a supported city.');
  const diet = normalizeDiet(profile.diet ?? 'veg');
  if (!diet) throw invalidInput('Invalid diet.');
  const allergens = normalizeAllergens(profile.allergens ?? []);
  const budget = profile.budget ?? 500;
  if (typeof budget !== 'number' || !Number.isFinite(budget) || budget < 1 || budget > 100_000) {
    throw invalidInput('Budget must be between ₹1 and ₹100,000.');
  }
  const address = typeof profile.address === 'string' ? profile.address.trim() : (profile.address?.label ?? '');
  if (typeof address !== 'string' || address.length > 500) throw invalidInput('Invalid delivery address.');
  const lat = profile.lat ?? profile.latitude ?? profile.address?.lat;
  const lng = profile.lng ?? profile.longitude ?? profile.address?.lng;
  if ((lat != null || lng != null) && !(typeof lat === 'number' && typeof lng === 'number' &&
     Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) throw invalidInput('Invalid address coordinates.');
  return { city, diet, allergens, budget, address,
    ...(lat != null ? { lat, lng } : {}) };
}
export const tokenHash = value => createHash('sha256').update(value).digest('hex');
const newToken = () => randomBytes(32).toString('base64url');

function makeState(profile) {
  return { profile, items: [], cartVersion: 0, checkout: null, orders: [], restrictions: {}, chat: {} };
}
function normalizeEmail(email) {
  return typeof email === 'string' ? email.trim().toLowerCase() : '';
}
const duplicateEmail = () => new StoreError(409,'Could not create the account. If you have an account, sign in.');

let databasePromise;
async function database() {
  if (!databasePromise) databasePromise = openDatabase().catch(error => {
    databasePromise = undefined;
    throw error;
  });
  return databasePromise;
}

async function openDatabase() {
  if (process.env.DATABASE_URL) {
    const { default: postgres } = await import('postgres');
    const options = { max: 3, prepare: false, connect_timeout: 10, idle_timeout: 45 };
    const sql = postgres(process.env.DATABASE_URL, options);
    // Chat callbacks may invoke the commerce API. Give chat locks a separate pool.
    const chatSql = postgres(process.env.DATABASE_URL, options);
    try {
      const [schema] = await sql`SELECT
        to_regclass('twiggy_users') IS NOT NULL AND
        to_regclass('twiggy_sessions') IS NOT NULL AND
        to_regclass('twiggy_sessions_user_id') IS NOT NULL AND
        to_regclass('twiggy_sessions_expires_at') IS NOT NULL AND
        to_regclass('twiggy_chats') IS NOT NULL AND
        to_regclass('twiggy_rate_buckets') IS NOT NULL AND
        to_regclass('twiggy_rate_buckets_expires_at') IS NOT NULL AND
        to_regclass('twiggy_partner_accounts') IS NOT NULL AND
        to_regclass('twiggy_partner_sessions') IS NOT NULL AND
        to_regclass('twiggy_partner_sessions_partner_id') IS NOT NULL AND
        to_regclass('twiggy_partner_sessions_expires_at') IS NOT NULL AS ready`;
      // Existing deployments need one readiness query, not a serialized round
      // of DDL on every new serverless isolate.
      if (!schema.ready) await sql.begin(async tx => {
        // Multiple serverless cold starts may attempt schema setup concurrently.
        await tx`select pg_advisory_xact_lock(653942701)`;
        await tx`CREATE TABLE IF NOT EXISTS twiggy_users (
          id uuid PRIMARY KEY, email text UNIQUE, password_hash text, state jsonb NOT NULL,
          created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP)`;
        await tx`CREATE TABLE IF NOT EXISTS twiggy_sessions (
          token_hash text PRIMARY KEY, user_id uuid NOT NULL REFERENCES twiggy_users ON DELETE CASCADE,
          expires_at bigint NOT NULL)`;
        await tx`CREATE INDEX IF NOT EXISTS twiggy_sessions_user_id ON twiggy_sessions(user_id)`;
        await tx`CREATE INDEX IF NOT EXISTS twiggy_sessions_expires_at ON twiggy_sessions(expires_at)`;
        await tx`CREATE TABLE IF NOT EXISTS twiggy_chats (
          user_id uuid PRIMARY KEY REFERENCES twiggy_users ON DELETE CASCADE, state jsonb NOT NULL)`;
        await tx`CREATE TABLE IF NOT EXISTS twiggy_rate_buckets (
          bucket_key text PRIMARY KEY, expires_at bigint NOT NULL, used integer NOT NULL)`;
        await tx`CREATE INDEX IF NOT EXISTS twiggy_rate_buckets_expires_at ON twiggy_rate_buckets(expires_at)`;
        await tx`CREATE TABLE IF NOT EXISTS twiggy_partner_accounts (
          id uuid PRIMARY KEY, email text UNIQUE, password_hash text, state jsonb NOT NULL)`;
        await tx`CREATE TABLE IF NOT EXISTS twiggy_partner_sessions (
          token_hash text PRIMARY KEY, partner_id uuid NOT NULL REFERENCES twiggy_partner_accounts ON DELETE CASCADE,
          expires_at bigint NOT NULL)`;
        await tx`CREATE INDEX IF NOT EXISTS twiggy_partner_sessions_expires_at ON twiggy_partner_sessions(expires_at)`;
        await tx`CREATE INDEX IF NOT EXISTS twiggy_partner_sessions_partner_id ON twiggy_partner_sessions(partner_id)`;
      });
    } catch (error) {
      await Promise.allSettled([sql.end({ timeout: 0 }), chatSql.end({ timeout: 0 })]);
      throw error;
    }
    return {
      partners:postgresPartners(sql),
      async create(id, email, passwordHash, state, token, expires) {
        await sql.begin(async tx => {
          await tx`INSERT INTO twiggy_users(id,email,password_hash,state) VALUES (${id},${email},${passwordHash},${tx.json(state)})`;
          await tx`INSERT INTO twiggy_sessions(token_hash,user_id,expires_at) VALUES (${token},${id},${expires})`;
        });
      },
      async findEmail(email) { return (await sql`SELECT id,password_hash,state->'profile' AS profile FROM twiggy_users WHERE email=${email}`)[0]; },
      async addSession(id, token, expires) {
        await sql`INSERT INTO twiggy_sessions(token_hash,user_id,expires_at) VALUES (${token},${id},${expires})`;
      },
      async lookup(token) {
        return (await sql`SELECT u.id,u.state->'profile' AS profile FROM twiggy_sessions s JOIN twiggy_users u ON u.id=s.user_id
          WHERE s.token_hash=${token} AND s.expires_at>${Date.now()}`)[0];
      },
      async takeRate(key,expires,max) {
        const result = await sql`INSERT INTO twiggy_rate_buckets(bucket_key,expires_at,used) VALUES (${key},${expires},1)
          ON CONFLICT (bucket_key) DO UPDATE SET used=twiggy_rate_buckets.used+1
          WHERE twiggy_rate_buckets.used<${max} RETURNING used`;
        return result.length===1;
      },
      async pruneExpired(cutoff) {
        await sql`WITH expired_buckets AS (DELETE FROM twiggy_rate_buckets WHERE expires_at<${cutoff}),
          expired_partners AS (DELETE FROM twiggy_partner_sessions WHERE expires_at<${cutoff})
          DELETE FROM twiggy_sessions WHERE expires_at<${cutoff}`;
        // Provisioning creates both rows atomically. Passwordless demo
        // accounts can never issue another session via partner login.
        await sql`DELETE FROM twiggy_partner_accounts p
          WHERE p.email IS NULL AND p.password_hash IS NULL AND NOT EXISTS
            (SELECT 1 FROM twiggy_partner_sessions s WHERE s.partner_id=p.id)`;
      },
      async withChat(id, fn) {
        return await chatSql.begin(async tx => {
          let [row] = await tx`SELECT state FROM twiggy_chats WHERE user_id=${id} FOR UPDATE`;
          if (!row) {
            // This first-use insert acquires KEY SHARE on the user, which is
            // compatible with the NO KEY UPDATE lock used by commerce below.
            // RETURNING avoids a second read unless another first turn won.
            [row] = await tx`INSERT INTO twiggy_chats(user_id,state) VALUES (${id},${tx.json({})})
              ON CONFLICT DO NOTHING RETURNING state`;
            if (!row) [row] = await tx`SELECT state FROM twiggy_chats WHERE user_id=${id} FOR UPDATE`;
          }
          const original = JSON.stringify(row.state);
          const result = await fn(row.state);
          if (original!==JSON.stringify(row.state)) {
            await tx`UPDATE twiggy_chats SET state=${tx.json(row.state)} WHERE user_id=${id}`;
          }
          return result;
        });
      },
      async revoke(token) { await sql`DELETE FROM twiggy_sessions WHERE token_hash=${token}`; },
      async readState(id,fn) {
        const [row] = await sql`SELECT state FROM twiggy_users WHERE id=${id}`;
        if (!row) throw new Error('Authentication required.');
        return await fn(row.state);
      },
      async transact(id, fn) {
        return await sql.begin(async tx => {
          const [row] = await tx`SELECT state FROM twiggy_users WHERE id=${id} FOR NO KEY UPDATE`;
          if (!row) throw new Error('Authentication required.');
          const original = JSON.stringify(row.state);
          const result = await fn(row.state);
          if (original !== JSON.stringify(row.state)) {
            await tx`UPDATE twiggy_users SET state=${tx.json(row.state)} WHERE id=${id}`;
          }
          return result;
        });
      }
    };
  }
  if (process.env.VERCEL || process.env.NODE_ENV === 'production') {
    throw new Error('DATABASE_URL is required for production.');
  }
  const file = process.env.TWIGGY_DB_PATH ?? resolve('.twiggy/twiggy.sqlite');
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS twiggy_users (id TEXT PRIMARY KEY, email TEXT UNIQUE, password_hash TEXT, state TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS twiggy_sessions (
      token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES twiggy_users ON DELETE CASCADE, expires_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS twiggy_sessions_user_id ON twiggy_sessions(user_id);
    CREATE INDEX IF NOT EXISTS twiggy_sessions_expires_at ON twiggy_sessions(expires_at);
    CREATE TABLE IF NOT EXISTS twiggy_chats (user_id TEXT PRIMARY KEY REFERENCES twiggy_users ON DELETE CASCADE, state TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS twiggy_rate_buckets (bucket_key TEXT PRIMARY KEY, expires_at INTEGER NOT NULL, used INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS twiggy_rate_buckets_expires_at ON twiggy_rate_buckets(expires_at);
    CREATE TABLE IF NOT EXISTS twiggy_partner_accounts (id TEXT PRIMARY KEY, email TEXT UNIQUE, password_hash TEXT, state TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS twiggy_partner_sessions (
      token_hash TEXT PRIMARY KEY, partner_id TEXT NOT NULL REFERENCES twiggy_partner_accounts ON DELETE CASCADE, expires_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS twiggy_partner_sessions_expires_at ON twiggy_partner_sessions(expires_at);
    CREATE INDEX IF NOT EXISTS twiggy_partner_sessions_partner_id ON twiggy_partner_sessions(partner_id);
  `);
  let pending = Promise.resolve();
  const chatPending = new Map();
  function serialized(fn) {
    const next = pending.then(fn);
    pending = next.catch(() => {});
    return next;
  }
  const get = (query, ...args) => db.prepare(query).get(...args);
  const run = (query, ...args) => db.prepare(query).run(...args);
  const decodeProfile = row => row ? { ...row, profile: JSON.parse(row.profile) } : undefined;
  async function transaction(fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = await fn();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  return {
    partners:sqlitePartners({get,run,serialized,transaction}),
    async closeForTests() {
      // Test callers must first stop HTTP admission and await their work.
      // Drain any final chat writes before releasing the SQLite/WAL handles.
      await Promise.allSettled(chatPending.values());
      await pending;
      db.close();
    },
    create(id, email, passwordHash, state, token, expires) {
      return serialized(() => transaction(() => {
        run('INSERT INTO twiggy_users(id,email,password_hash,state) VALUES (?,?,?,?)', id, email, passwordHash, JSON.stringify(state));
        run('INSERT INTO twiggy_sessions(token_hash,user_id,expires_at) VALUES (?,?,?)', token, id, expires);
      }));
    },
    findEmail(email) {
      return serialized(() => decodeProfile(get("SELECT id,password_hash,json_extract(state,'$.profile') AS profile FROM twiggy_users WHERE email=?", email)));
    },
    addSession(id, token, expires) {
      return serialized(() => run('INSERT INTO twiggy_sessions(token_hash,user_id,expires_at) VALUES (?,?,?)', token, id, expires));
    },
    lookup(token) {
      return serialized(() => decodeProfile(get(`SELECT u.id,json_extract(u.state,'$.profile') AS profile FROM twiggy_sessions s JOIN twiggy_users u ON u.id=s.user_id
        WHERE s.token_hash=? AND s.expires_at>?`, token, Date.now())));
    },
    takeRate(key,expires,max) {
      return serialized(() => run(`INSERT INTO twiggy_rate_buckets(bucket_key,expires_at,used) VALUES (?,?,1)
        ON CONFLICT(bucket_key) DO UPDATE SET used=twiggy_rate_buckets.used+1 WHERE twiggy_rate_buckets.used<?`,
      key,expires,max).changes===1);
    },
    pruneExpired(cutoff) {
      return serialized(() => {
        run('DELETE FROM twiggy_rate_buckets WHERE expires_at<?',cutoff);
        run('DELETE FROM twiggy_sessions WHERE expires_at<?',cutoff);
        run('DELETE FROM twiggy_partner_sessions WHERE expires_at<?',cutoff);
        run(`DELETE FROM twiggy_partner_accounts WHERE email IS NULL AND password_hash IS NULL AND NOT EXISTS
          (SELECT 1 FROM twiggy_partner_sessions s WHERE s.partner_id=twiggy_partner_accounts.id)`);
      });
    },
    async withChat(id, fn) {
      const last = chatPending.get(id) ?? Promise.resolve();
      const next = last.catch(() => {}).then(async () => {
        const row = await serialized(() => get('SELECT state FROM twiggy_chats WHERE user_id=?', id));
        const state = row ? JSON.parse(row.state) : {};
        const result = await fn(state);
        const updated = JSON.stringify(state);
        if (updated!==(row?.state ?? '{}')) {
          await serialized(() => run(`INSERT INTO twiggy_chats(user_id,state) VALUES (?,?)
            ON CONFLICT(user_id) DO UPDATE SET state=excluded.state`, id, updated));
        }
        return result;
      });
      chatPending.set(id, next);
      try { return await next; }
      finally { if (chatPending.get(id) === next) chatPending.delete(id); }
    },
    revoke(token) { return serialized(() => run('DELETE FROM twiggy_sessions WHERE token_hash=?', token)); },
    async readState(id,fn) {
      const row = await serialized(() => get('SELECT state FROM twiggy_users WHERE id=?',id));
      if (!row) throw new Error('Authentication required.');
      return await fn(JSON.parse(row.state));
    },
    transact(id, fn) {
      return serialized(() => transaction(async () => {
        const row = get('SELECT state FROM twiggy_users WHERE id=?', id);
        if (!row) throw new Error('Authentication required.');
        const state = JSON.parse(row.state);
        const result = await fn(state);
        const updated = JSON.stringify(state);
        if (updated !== row.state) run('UPDATE twiggy_users SET state=? WHERE id=?', updated, id);
        return result;
      }));
    }
  };
}

// A Windows process cannot remove a fixture directory while SQLite still
// owns its file handles. This internal helper is deliberately test-only;
// it must never close a live application or hosted database connection.
export async function closeTestDatabase() {
  if (process.env.NODE_ENV !== 'test' || process.env.DATABASE_URL || process.env.VERCEL) {
    throw new Error('Only a local test SQLite database can be closed here.');
  }
  if (!databasePromise) return;
  const active = await databasePromise;
  if (typeof active.closeForTests !== 'function') throw new Error('Expected a test SQLite connection.');
  await active.closeForTests();
  databasePromise = undefined;
}

export async function createUser(profile, credentials) {
  const normalized = normalizeProfile(profile);
  const id = randomUUID(), token = newToken();
  let email = null, passwordHash = null;
  if (credentials) {
    email = normalizeEmail(credentials.email);
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw invalidInput('Enter a valid email address.');
    const password = credentials.password;
    if (typeof password !== 'string' || password.length < 8 || Buffer.byteLength(password) > 256) {
      throw invalidInput('Password must be at least 8 characters and at most 256 bytes.');
    }
    const salt = randomBytes(16).toString('hex');
    passwordHash = `${salt}:${(await hashPassword(password, salt, 64)).toString('hex')}`;
  }
  try {
    await (await database()).create(id, email, passwordHash, makeState(normalized), tokenHash(token),
      Date.now() + (credentials ? SESSION_MS : EVAL_SESSION_MS));
  } catch (error) {
    if (email && (error.code === '23505' || /UNIQUE constraint failed: twiggy_users.email/i.test(error.message))) throw duplicateEmail();
    throw error;
  }
  return { id, token, profile: normalized };
}
export async function login(email, password) {
  email = normalizeEmail(email);
  if (email.length > 254 || typeof password !== 'string' || Buffer.byteLength(password) > 256) throw invalidCredentials();
  const db = await database();
  const row = await db.findEmail(email);
  const [salt, expected] = (row?.password_hash ?? `${'0'.repeat(32)}:${'0'.repeat(128)}`).split(':');
  const digest = await hashPassword(password, salt, 64);
  if (!timingSafeEqual(digest, Buffer.from(expected, 'hex')) || !row) throw invalidCredentials();
  const token = newToken();
  await db.addSession(row.id, tokenHash(token), Date.now() + SESSION_MS);
  return { id: row.id, token, profile: row.profile };
}
export async function authenticate(token) {
  if (typeof token !== 'string' || !/^[a-zA-Z0-9_-]{43}$/.test(token)) return null;
  const row = await (await database()).lookup(tokenHash(token));
  return row ? { id: row.id, profile: row.profile } : null;
}
let pruneAfter = 0;
export async function takeRateBucket(key,expires,max) {
  const db = await database();
  const now = Date.now();
  if (now>=pruneAfter) {
    pruneAfter = now + 10 * 60_000;
    // Keep a short cushion for in-flight requests near minute boundaries.
    await db.pruneExpired(now-60_000).catch(()=>{});
  }
  return await db.takeRate(key,expires,max);
}
export async function revokeToken(token) {
  if (typeof token === 'string' && /^[a-zA-Z0-9_-]{43}$/.test(token)) await (await database()).revoke(tokenHash(token));
}
function validateId(userId) {
  if (typeof userId !== 'string' || !/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(userId)) {
    throw new Error('Authentication required.');
  }
}
export async function transact(userId, callback) {
  validateId(userId);
  return await (await database()).transact(userId, callback);
}
export async function readState(userId, callback) {
  validateId(userId);
  return await (await database()).readState(userId,callback);
}
export async function withChat(userId, callback) {
  validateId(userId);
  return await (await database()).withChat(userId, callback);
}
export async function partnerStorage() {
  return (await database()).partners;
}
