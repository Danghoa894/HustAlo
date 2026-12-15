import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLogger } from '../../infra/logger/logger';
import { createPresenceSweeper } from './presence.sweeper';

describe('presence.sweeper (AC-061, EC-PRES-003)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('claim offline-pending và expired leases với mốc thời gian chuẩn xác', async () => {
    const nowMs = Date.parse('2026-11-04T10:00:00.000Z');
    const claimOfflinePending = vi.fn().mockResolvedValue(['u-pending']);
    const claimExpiredLeases = vi.fn().mockResolvedValue(['u-expired']);
    const onOffline = vi.fn().mockResolvedValue(undefined);

    const sweeper = createPresenceSweeper({
      repo: { claimOfflinePending, claimExpiredLeases },
      onOffline,
      graceMs: 5_000,
      leaseMs: 45_000,
      sweepMs: 1_000,
      batchSize: 50,
      now: () => nowMs,
      logger: createLogger({ level: 'silent' }),
    });

    await sweeper.runOnce();

    expect(claimOfflinePending).toHaveBeenCalledWith(nowMs, 50);
    expect(claimExpiredLeases).toHaveBeenCalledWith(nowMs, 50);
    expect(onOffline).toHaveBeenNthCalledWith(1, 'u-pending', new Date(nowMs - 5_000));
    expect(onOffline).toHaveBeenNthCalledWith(2, 'u-expired', new Date(nowMs - 45_000));
  });

  it('start/stop chạy định kỳ không tạo timer trùng và bắt lỗi an toàn', async () => {
    vi.useFakeTimers();
    const claimOfflinePending = vi.fn().mockRejectedValueOnce(new Error('redis down')).mockResolvedValue([]);
    const claimExpiredLeases = vi.fn().mockResolvedValue([]);
    const onOffline = vi.fn().mockResolvedValue(undefined);

    const sweeper = createPresenceSweeper({
      repo: { claimOfflinePending, claimExpiredLeases },
      onOffline,
      graceMs: 5_000,
      leaseMs: 45_000,
      sweepMs: 500,
      logger: createLogger({ level: 'silent' }),
    });

    sweeper.start();
    sweeper.start(); // gọi lần 2 không tạo thêm interval

    await vi.advanceTimersByTimeAsync(1_000);
    expect(claimOfflinePending).toHaveBeenCalledTimes(2);

    sweeper.stop();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(claimOfflinePending).toHaveBeenCalledTimes(2);
  });
});
