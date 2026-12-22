import { primaryKey, table, text } from 'sdk/db';

// The bot's lists (users, styles, inbox, answers): one row for each record. `body`
// is the same JSON record that the server on Render keeps in data/*.json.
export const records = table('records', {
  store: text('store').notNull(),
  id: text('id').notNull(),
  body: text('body').notNull(),
}, (t) => ({
  pk: primaryKey({ columns: [t.store, t.id] }),
}));
