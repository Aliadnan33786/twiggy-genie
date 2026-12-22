import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const hashPassword = promisify(scrypt);
export const cities = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Pune', 'Chennai'];
export const cityCoordinates = Object.freeze({
  Bengaluru: [12.9716, 77.5946], Mumbai: [19.076, 72.8777], Delhi: [28.6139, 77.209],
  Hyderabad: [17.385, 78.4867], Pune: [18.5204, 73.8567], Chennai: [13.0827, 80.2707]
});
const SESSION_MS = 30 * 24 * 60 * 60 * 1000;
const EVAL_SESSION_MS = 24 * 60 * 60 * 1000;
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
    throw new Error('Allergens must be a list of names.');
  }
  // "Nuts" is ambiguous: exclude peanuts as well as tree nuts.
  return [...new Set(value.flatMap(x => ['nut','nuts'].includes(normalizeKey(x)) ? ['peanut','tree_nut'] : [normalizeAllergen(x)]))];
}
export function normalizeCity(value) {
  const key = normalizeKey(value);
  return key === 'bangalore' ? 'Bengaluru' : cities.find(city => normalizeKey(city) === key);
}
export function normalizeProfile(profile = {}) {
  if (!profile || typeof profile !== 'object' || Array.isArray(profile)) throw new Error('Profile must be an object.');
  const city = normalizeCity(profile.city);
  if (!city) throw new Error('Please choose a supported city.');
  const diet = normalizeDiet(profile.diet ?? 'veg');
  if (!diet) throw new Error('Invalid diet.');
  const allergens = normalizeAllergens(profile.allergens ?? []);
  const budget = profile.budget ?? 500;
  if (typeof budget !== 'number' || !Number.isFinite(budget) || budget < 1 || budget > 100_000) {
    throw new Error('Budget must be between ₹1 and ₹100,000.');
  }
  const address = typeof profile.address === 'string' ? profile.address.trim() : (profile.address?.label ?? '');
  if (typeof address !== 'string' || address.length > 500) throw new Error('Invalid delivery address.');
  const lat = profile.lat ?? profile.latitude ?? profile.address?.lat;
  const lng = profile.lng ?? profile.longitude ?? profile.address?.lng;
  if ((lat != null || lng != null) && !(typeof lat === 'number' && typeof lng === 'number' &&
     Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) throw new Error('Invalid address coordinates.');
  return { city, diet, allergens, budget: Math.round(budget * 100) / 100, address,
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
const duplicateEmail = () => new Error('An account with this email already exists.');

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
    const options = { max: 3, prepare: false, connect_timeout: 10, idle_timeout: 15 };
    const sql = postgres(process.env.DATABASE_URL, options);
    // Chat callbacks may invoke the commerce API. Give chat locks a separate pool.
    const chatSql = postgres(process.env.DATABASE_URL, options);
    try {
      await sql.begin(async tx => {
        // Multiple serverless cold starts may attempt schema setup concurrently.
        await tx`select pg_advisory_xact_lock(653942701)`;
        await tx`CREATE TABLE IF NOT EXISTS twiggy_users (
          id uuid PRIMARY KEY, email text UNIQUE, password_hash text, state jsonb NOT NULL,
          created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP)`;
        await tx`CREATE TABLE IF NOT EXISTS twiggy_sessions (
          token_hash text PRIMARY KEY, user_id uuid NOT NULL REFERENCES twiggy_users ON DELETE CASCADE,
          expires_at bigint NOT NULL)`;
        await tx`CREATE INDEX IF NOT EXISTS twiggy_sessions_user_id ON twiggy_sessions(user_id)`;
        await tx`CREATE TABLE IF NOT EXISTS twiggy_chats (
          user_id uuid PRIMARY KEY REFERENCES twiggy_users ON DELETE CASCADE, state jsonb NOT NULL)`;
      });
    } catch (error) {
      await Promise.allSettled([sql.end({ timeout: 0 }), chatSql.end({ timeout: 0 })]);
      throw error;
    }
    return {
      async create(id, email, passwordHash, state, token, expires) {
        await sql.begin(async tx => {
          await tx`INSERT INTO twiggy_users(id,email,password_hash,state) VALUES (${id},${email},${passwordHash},${tx.json(state)})`;
          await tx`INSERT INTO twiggy_sessions(token_hash,user_id,expires_at) VALUES (${token},${id},${expires})`;
        });
      },
      async findEmail(email) { return (await sql`SELECT id,password_hash,state FROM twiggy_users WHERE email=${email}`)[0]; },
      async addSession(id, token, expires) {
        await sql`INSERT INTO twiggy_sessions(token_hash,user_id,expires_at) VALUES (${token},${id},${expires})`;
      },
      async lookup(token) {
        return (await sql`SELECT u.id,u.state FROM twiggy_sessions s JOIN twiggy_users u ON u.id=s.user_id
          WHERE s.token_hash=${token} AND s.expires_at>${Date.now()}`)[0];
      },
      async withChat(id, fn) {
        // Commit the FK insert before calling back into authenticated MCP.
        await chatSql`INSERT INTO twiggy_chats(user_id,state) VALUES (${id},${chatSql.json({})}) ON CONFLICT DO NOTHING`;
        return await chatSql.begin(async tx => {
          const [row] = await tx`SELECT state FROM twiggy_chats WHERE user_id=${id} FOR UPDATE`;
          const result = await fn(row.state);
          await tx`UPDATE twiggy_chats SET state=${tx.json(row.state)} WHERE user_id=${id}`;
          return result;
        });
      },
      async revoke(token) { await sql`DELETE FROM twiggy_sessions WHERE token_hash=${token}`; },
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
    CREATE TABLE IF NOT EXISTS twiggy_chats (user_id TEXT PRIMARY KEY REFERENCES twiggy_users ON DELETE CASCADE, state TEXT NOT NULL);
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
  const decode = row => row ? { ...row, state: JSON.parse(row.state) } : undefined;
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
    create(id, email, passwordHash, state, token, expires) {
      return serialized(() => transaction(() => {
        run('INSERT INTO twiggy_users(id,email,password_hash,state) VALUES (?,?,?,?)', id, email, passwordHash, JSON.stringify(state));
        run('INSERT INTO twiggy_sessions(token_hash,user_id,expires_at) VALUES (?,?,?)', token, id, expires);
      }));
    },
    findEmail(email) { return serialized(() => decode(get('SELECT id,password_hash,state FROM twiggy_users WHERE email=?', email))); },
    addSession(id, token, expires) {
      return serialized(() => run('INSERT INTO twiggy_sessions(token_hash,user_id,expires_at) VALUES (?,?,?)', token, id, expires));
    },
    lookup(token) {
      return serialized(() => decode(get(`SELECT u.id,u.state FROM twiggy_sessions s JOIN twiggy_users u ON u.id=s.user_id
        WHERE s.token_hash=? AND s.expires_at>?`, token, Date.now())));
    },
    async withChat(id, fn) {
      const last = chatPending.get(id) ?? Promise.resolve();
      const next = last.catch(() => {}).then(async () => {
        const row = await serialized(() => get('SELECT state FROM twiggy_chats WHERE user_id=?', id));
        const state = row ? JSON.parse(row.state) : {};
        const result = await fn(state);
        await serialized(() => run(`INSERT INTO twiggy_chats(user_id,state) VALUES (?,?)
          ON CONFLICT(user_id) DO UPDATE SET state=excluded.state`, id, JSON.stringify(state)));
        return result;
      });
      chatPending.set(id, next);
      try { return await next; }
      finally { if (chatPending.get(id) === next) chatPending.delete(id); }
    },
    revoke(token) { return serialized(() => run('DELETE FROM twiggy_sessions WHERE token_hash=?', token)); },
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

export async function createUser(profile, credentials) {
  const normalized = normalizeProfile(profile);
  const id = randomUUID(), token = newToken();
  let email = null, passwordHash = null;
  if (credentials) {
    email = normalizeEmail(credentials.email);
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Enter a valid email address.');
    const password = credentials.password;
    if (typeof password !== 'string' || password.length < 8 || Buffer.byteLength(password) > 256) {
      throw new Error('Password must be at least 8 characters and at most 256 bytes.');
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
  if (email.length > 254 || typeof password !== 'string' || Buffer.byteLength(password) > 256) throw new Error('Invalid email or password.');
  const db = await database();
  const row = await db.findEmail(email);
  const [salt, expected] = (row?.password_hash ?? `${'0'.repeat(32)}:${'0'.repeat(128)}`).split(':');
  const digest = await hashPassword(password, salt, 64);
  if (!timingSafeEqual(digest, Buffer.from(expected, 'hex')) || !row) throw new Error('Invalid email or password.');
  const token = newToken();
  await db.addSession(row.id, tokenHash(token), Date.now() + SESSION_MS);
  return { id: row.id, token, profile: row.state.profile };
}
export async function authenticate(token) {
  if (typeof token !== 'string' || !/^[a-zA-Z0-9_-]{43}$/.test(token)) return null;
  const row = await (await database()).lookup(tokenHash(token));
  return row ? { id: row.id, profile: row.state.profile } : null;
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
export async function withChat(userId, callback) {
  validateId(userId);
  return await (await database()).withChat(userId, callback);
}
