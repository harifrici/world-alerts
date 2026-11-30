import type { Pipeline } from './pipeline/index.js';
import type { Source } from './sources/types.js';

export type Scheduler = {
  /** Stops new polls and resolves once in-flight polls finish (so shutdown can then drain sends and close the DB). */
  stop(): Promise<void>;
  /** Run one poll of a source now (respects the no-overlap guard). */
  pollNow(name: string): Promise<void>;
};

/**
 * Polls each source once at start, then every `intervalMs`. A source never overlaps itself (a tick that
 * finds the previous poll still running is skipped). Errors are logged; later ticks continue.
 * Started from index.ts, not buildApp, so tests and tools never start timers.
 */
export function startScheduler(deps: {
  sources: Source[];
  pipeline: Pick<Pipeline, 'ingest'>;
  log?: (msg: string, extra?: object) => void;
}): Scheduler {
  const log = deps.log ?? (() => {});
  const running = new Map<string, Promise<void>>();
  const timers: ReturnType<typeof setInterval>[] = [];
  let stopped = false;

  async function poll(source: Source) {
    if (stopped) return;
    if (running.has(source.name)) {
      log('poll skipped: previous poll still running', { source: source.name });
      return;
    }
    const job = (async () => {
      try {
        const events = await source.fetch();
        const result = await deps.pipeline.ingest(source.name, events);
        log('poll done', { source: source.name, ...result });
      } catch (err) {
        log('poll failed', { source: source.name, error: err instanceof Error ? err.message : String(err) });
      } finally {
        running.delete(source.name);
      }
    })();
    running.set(source.name, job);
    await job;
  }

  for (const source of deps.sources) {
    void poll(source);
    timers.push(setInterval(() => void poll(source), source.intervalMs));
  }

  return {
    async stop() {
      stopped = true;
      timers.forEach(clearInterval);
      await Promise.all([...running.values()]);
    },
    async pollNow(name) {
      const source = deps.sources.find((s) => s.name === name);
      if (!source) throw new Error(`Unknown source "${name}"`);
      await poll(source);
    },
  };
}
