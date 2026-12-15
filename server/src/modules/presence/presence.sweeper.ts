// server/src/modules/presence/presence.sweeper.ts — quét định kỳ presence:offline-pending và lease hết hạn
// (kiến trúc §4.1, §7(d), AC-061, EC-PRES-003).
import type { Logger } from 'pino';
import type { PresenceRepository } from './presence.repository';

const DEFAULT_SWEEP_BATCH = 200;

export interface PresenceSweeperDeps {
  repo: Pick<PresenceRepository, 'claimOfflinePending' | 'claimExpiredLeases'>;
  onOffline: (userId: string, at: Date) => Promise<void>;
  graceMs: number;
  leaseMs: number;
  sweepMs: number;
  batchSize?: number;
  now?: () => number;
  logger: Logger;
}

export function createPresenceSweeper(deps: PresenceSweeperDeps) {
  const { repo, onOffline, graceMs, leaseMs, sweepMs, logger } = deps;
  const batchSize = deps.batchSize ?? DEFAULT_SWEEP_BATCH;
  const now = deps.now ?? Date.now;
  let timer: NodeJS.Timeout | null = null;

  async function runOnce(): Promise<void> {
    const t = now();
    const pending = await repo.claimOfflinePending(t, batchSize);
    // offline-pending có score = lúc ngắt + grace → lúc ngắt ≈ now - grace (AC-061).
    for (const userId of pending) await onOffline(userId, new Date(t - graceMs));
    const expired = await repo.claimExpiredLeases(t, batchSize);
    // presence:users có score = hạn lease → lần gia hạn cuối ≈ now - lease (EC-PRES-003, instance chết).
    for (const userId of expired) await onOffline(userId, new Date(t - leaseMs));
  }

  function start(): void {
    if (timer) return;
    timer = setInterval(() => {
      runOnce().catch((err: unknown) => {
        logger.warn({ err: (err as Error).message, job: 'sweep' }, 'presence job lỗi');
      });
    }, sweepMs);
  }

  function stop(): void {
    if (!timer) return;
    clearInterval(timer);
    timer = null;
  }

  return { runOnce, start, stop };
}

export type PresenceSweeper = ReturnType<typeof createPresenceSweeper>;
