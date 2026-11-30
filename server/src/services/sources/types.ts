import type { Category } from '../../db/schema.js';

/** One event as a source reports it, before storage. `externalId` is the source's own id (dedupe key). */
export type NormalizedEvent = {
  externalId: string;
  category: Category;
  title: string;
  body?: string | null;
  url?: string | null;
  severity?: string | null;
  occurredAt: Date;
  /**
   * Other ids the source has used for the same real-world event (including externalId). If any alias is
   * already stored for this source, the event is a duplicate. E.g. USGS can switch a quake's preferred id
   * between networks (pt…, us…, at…) across feed updates.
   */
  aliases?: string[];
};

/**
 * A polled event source (T11+). `fetch()` must return ONLY important events: each source applies its own
 * threshold (D14), e.g. USGS magnitude ≥ 5. Adding a source = implement this + register it with the scheduler.
 */
export interface Source {
  name: string;
  category: Category;
  intervalMs: number;
  fetch(): Promise<NormalizedEvent[]>;
}
