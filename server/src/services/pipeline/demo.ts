// Live end-to-end check: npm run pipeline:demo -w server
// Ingests one manual Disasters event into the dev DB through the real channel registry (Ethereal email),
// then prints the result and the notifications it recorded.
import { eq } from 'drizzle-orm';
import { openDb, runMigrations } from '../../db/client.js';
import { events, notifications } from '../../db/schema.js';
import { defaultChannels } from '../channels/index.js';
import { buildManualEvent, MANUAL_SOURCE } from '../sources/manual.js';
import { createPipeline } from './index.js';

const db = openDb();
runMigrations(db);
const pipeline = createPipeline({ db, channels: defaultChannels, log: (m, x) => console.log(m, x ?? '') });

const event = buildManualEvent({
  category: 'disasters',
  title: 'Demo: M6.4 earthquake off the coast',
  body: 'Manual demo event ingested by the pipeline:demo script.',
  url: 'https://earthquake.usgs.gov/earthquakes/map/',
  severity: 'M6.4',
});
const result = await pipeline.ingest(MANUAL_SOURCE, [event], { alwaysNotify: true });
console.log('ingest result:', result);

const stored = db.select().from(events).where(eq(events.externalId, event.externalId)).get()!;
const rows = db.select().from(notifications).where(eq(notifications.eventId, stored.id)).all();
console.table(rows.map((n) => ({ alertId: n.alertId, channel: n.channel, status: n.status, error: n.error, previewUrl: n.previewUrl })));
db.$client.close();
