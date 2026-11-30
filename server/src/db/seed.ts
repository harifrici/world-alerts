import bcrypt from 'bcryptjs';
import { eq } from 'drizzle-orm';
import { pathToFileURL } from 'node:url';
import { openDb, runMigrations, type Db } from './client.js';
import { alerts, normalizeEmail, userChannels, users, type Category, type ChannelType } from './schema.js';

// Demo-only test password, documented in server/.env.example.
const DEMO_PASSWORD = 'password123';

type DemoUser = {
  email: string;
  name: string;
  channels: { type: ChannelType; enabled: boolean; config: Record<string, unknown> }[];
  categories: Category[];
};

const DEMO_USERS: DemoUser[] = [
  {
    email: 'alice@example.com',
    name: 'Alice',
    channels: [{ type: 'email', enabled: true, config: { to: 'alice@example.com' } }],
    categories: ['news', 'disasters'],
  },
  {
    email: 'bob@example.com',
    name: 'Bob',
    channels: [
      { type: 'email', enabled: true, config: { to: 'bob@example.com' } },
      { type: 'slack', enabled: false, config: { webhookUrl: '' } },
    ],
    categories: ['markets'],
  },
];

/** Idempotent: existing users/channels/alerts are left as they are (admin edits survive a re-seed). */
export function seed(db: Db): void {
  const passwordHash = bcrypt.hashSync(DEMO_PASSWORD, 10);
  db.transaction((tx) => {
    for (const u of DEMO_USERS) {
      const email = normalizeEmail(u.email);
      tx.insert(users).values({ email, name: u.name, passwordHash }).onConflictDoNothing().run();
      const user = tx.select({ id: users.id }).from(users).where(eq(users.email, email)).get();
      if (!user) throw new Error(`seed: user ${u.email} missing after insert`);
      for (const c of u.channels) {
        tx.insert(userChannels).values({ userId: user.id, ...c }).onConflictDoNothing().run();
      }
      for (const category of u.categories) {
        tx.insert(alerts).values({ userId: user.id, category }).onConflictDoNothing().run();
      }
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const db = openDb();
  runMigrations(db);
  seed(db);
  db.$client.close();
  console.log(`seeded ${DEMO_USERS.length} demo users`);
}
