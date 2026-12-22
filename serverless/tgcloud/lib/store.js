// Keeps the bot's JSON lists as rows of one table: a run reads only the rows it
// needs and writes back only the records it has changed.

const MAX_ATTEMPTS = 4;

const byId = list => new Map(list.map(record => [String(record.id), record]));

/** Applies what changed between `before` and `after` to `current`, field by field. */
export function mergeChange(before, after, current) {
  const merged = { ...current };
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (JSON.stringify(before[key]) === JSON.stringify(after[key])) continue;
    if (after[key] === undefined) delete merged[key];
    else merged[key] = after[key];
  }
  return merged;
}

export function createStore(db) {
  const select = async (where, params) => (await db.all(
    `SELECT body FROM records WHERE ${where} ORDER BY rowid`, params
  )).map(row => row.body);

  const readAll = async store => (await select('store = :store', { ':store': store })).map(JSON.parse);

  // Ids that start with the user's id: "42" itself or "42-<message>".
  const readOwn = async (store, userId) => (await select(
    "store = :store AND (id = :id OR (id >= :id || '-' AND id < :id || '.'))",
    { ':store': store, ':id': String(userId) }
  )).map(JSON.parse);

  // Repeats when another run has changed the same record in between.
  async function change(store, id, before, after) {
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const [current] = await select('store = :store AND id = :id', { ':store': store, ':id': id });
      const next = JSON.stringify(current && before ? mergeChange(before, after, JSON.parse(current)) : after);
      if (current === next) return;
      const result = current === undefined
        ? await db.run('INSERT INTO records (store, id, body) VALUES (:store, :id, :next) ON CONFLICT DO NOTHING',
          { ':store': store, ':id': id, ':next': next })
        : await db.run('UPDATE records SET body = :next WHERE store = :store AND id = :id AND body = :current',
          { ':store': store, ':id': id, ':next': next, ':current': current });
      if (result.rowsAffected > 0) return;
    }
    throw new Error(`Record of ${store} was not saved`);
  }

  /** Returns the records that were changed. */
  async function saveChanges(store, before, after) {
    const changed = [];
    const old = byId(before);
    const now = byId(after);
    for (const [id, record] of now) {
      const previous = old.get(id);
      if (!previous || JSON.stringify(previous) !== JSON.stringify(record)) {
        await change(store, id, previous, record);
        changed.push(record);
      }
    }
    for (const id of old.keys()) {
      if (!now.has(id)) await db.run('DELETE FROM records WHERE store = :store AND id = :id', { ':store': store, ':id': id });
    }
    return changed;
  }

  const key = (store, id) => ({ ':store': store, ':id': String(id) });

  /** One value, or null. */
  async function get(store, id) {
    const [body] = await select('store = :store AND id = :id', key(store, id));
    return body === undefined ? null : JSON.parse(body);
  }

  const put = (store, id, value) => db.run(
    'INSERT INTO records (store, id, body) VALUES (:store, :id, :body) ON CONFLICT (store, id) DO UPDATE SET body = excluded.body',
    { ...key(store, id), ':body': JSON.stringify(value) }
  );

  /** Saves a value under a free id; false when the id is taken. */
  const claim = async (store, id, value) => (await db.run(
    'INSERT INTO records (store, id, body) VALUES (:store, :id, :body) ON CONFLICT DO NOTHING',
    { ...key(store, id), ':body': JSON.stringify(value) }
  )).rowsAffected > 0;

  /** False when there was nothing to remove: of two runs only one gets true. */
  const remove = async (store, id) =>
    (await db.run('DELETE FROM records WHERE store = :store AND id = :id', key(store, id))).rowsAffected > 0;

  /** Removes what readOwn finds; returns how many rows that was. */
  const removeOwn = async (store, ownerId) => (await db.run(
    "DELETE FROM records WHERE store = :store AND (id = :id OR (id >= :id || '-' AND id < :id || '.'))",
    key(store, ownerId)
  )).rowsAffected;

  const entries = async store => (await db.all('SELECT id, body FROM records WHERE store = :store', { ':store': store }))
    .map(row => ({ id: row.id, value: JSON.parse(row.body) }));

  return { readAll, readOwn, saveChanges, get, put, claim, remove, removeOwn, entries };
}
