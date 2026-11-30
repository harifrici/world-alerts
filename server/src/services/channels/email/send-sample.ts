// Manual check: npm run email:sample -w server -- [to]
// Sends one sample notification through the real Ethereal-backed email channel and prints the preview URL.
import { sendVia } from '../index.js';

const to = process.argv[2] ?? 'alice@example.com';
const result = await sendVia(
  'email',
  { to },
  {
    source: 'manual',
    category: 'disasters',
    title: 'Sample alert: M6.2 earthquake near the coast',
    body: 'This is a sample notification from World Alerts, sent by the email:sample script. <b>HTML is escaped</b>.',
    url: 'https://earthquake.usgs.gov/',
    severity: 'M6.2',
    occurredAt: new Date(),
  },
);
console.log(`Sent to ${to}. Preview: ${result.previewUrl ?? '(no preview URL)'}`);
