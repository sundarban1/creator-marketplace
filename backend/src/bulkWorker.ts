// Standalone Bulk Messaging worker process: `npm run worker:bulk` (built:
// `node dist/bulkWorker.js`). Runs only queue consumers + the sweep — no HTTP
// server — so delivery load never competes with API requests. Pair with
// BULK_WORKER_MODE=external on the API service. Safe to run N copies.
import './instrument';
import { installProcessGuards } from './config/processGuards';
import { logger } from './config/logger';
import { closeQueues } from './config/queue';
import { env } from './config/env';
import prisma from './prisma';
import { startBulkMessagingWorkers, stopBulkMessagingWorkers } from './workers/bulkMessagingWorkers';

installProcessGuards();

if (!env.REDIS_QUEUE_URL) {
  logger.error('bulk worker: REDIS_QUEUE_URL is required');
  process.exit(1);
}

startBulkMessagingWorkers('external');

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info(`bulk worker: ${signal} received, draining…`);
  // Generous: an in-flight send completes and its job hands back; anything
  // unfinished resumes from Postgres on another worker.
  await Promise.race([
    (async () => { await stopBulkMessagingWorkers(); await closeQueues(); })(),
    new Promise((r) => setTimeout(r, 25_000)),
  ]);
  await prisma.$disconnect();
  process.exit(0);
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
