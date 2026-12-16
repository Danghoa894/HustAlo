import type { Conversation } from '@hustalo/shared';
import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SecretCrypto } from '../../lib/e2ee/envelope';
import type { KnownIdentity } from '../../lib/e2ee/signal-store';
import { useE2eeStore } from '../../stores/e2ee.store';
import { useSecretSession } from './useSecretSession';

const runtimeState = vi.hoisted(() => ({ crypto: null as SecretCrypto | null }));

vi.mock('./e2ee-runtime', () => ({
  getSecretCrypto: () => Promise.resolve(runtimeState.crypto),
}));

function makeFakeCrypto(peerDevices: KnownIdentity[]): SecretCrypto {
  return {
    checkIdentities: vi.fn(() => Promise.resolve()),
    hasSessionWith: vi.fn(() => Promise.resolve(peerDevices.length > 0)),
    store: {
      identitiesOf: vi.fn(() => Promise.resolve(peerDevices)),
      acceptIdentity: vi.fn(() => Promise.resolve()),
      setVerified: vi.fn(() => Promise.resolve()),
    },
  } as unknown as SecretCrypto;
}

const sampleConversation: Conversation = {
  id: '6720b1b2c3d4e5f601234599',
  type: 'SECRET',
  title: null,
  createdBy: 'u-alice',
  memberCount: 2,
  members: [
    {
      userId: 'u-alice',
      user: { id: 'u-alice', username: 'alice', displayName: 'Alice', avatarUrl: null },
      role: 'MEMBER',
      joinedAt: '2026-11-01T00:00:00.000Z',
      lastDeliveredMessageId: null,
      lastReadMessageId: null,
    },
    {
      userId: 'u-bob',
      user: { id: 'u-bob', username: 'bob', displayName: 'Bob', avatarUrl: null },
      role: 'MEMBER',
      joinedAt: '2026-11-01T00:00:00.000Z',
      lastDeliveredMessageId: null,
      lastReadMessageId: null,
    },
  ],
  canMessage: true,
  blockedByMe: false,
  createdAt: '2026-11-01T00:00:00.000Z',
  lastMessageAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-01T00:00:00.000Z',
};

const bobDevice: KnownIdentity = {
  address: 'u-bob.1',
  userId: 'u-bob',
  deviceId: 'dev-bob',
  identityKey: 'QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVowMTIzNDU=',
  verified: false,
  changed: false,
  wasVerified: false,
  needsRebuild: false,
};

function Probe() {
  const session = useSecretSession(sampleConversation, 'u-alice');
  return (
    <div>
      <span data-testid="status">{session?.status ?? 'NONE'}</span>
      <span data-testid="devices">{String(session?.peerDevices.length ?? 0)}</span>
    </div>
  );
}

describe('useSecretSession — hồi quy đăng xuất và đăng nhập lại', () => {
  afterEach(() => {
    runtimeState.crypto = null;
    useE2eeStore.getState().reset();
    vi.restoreAllMocks();
  });

  it('tự cập nhật khi E2EE runtime khởi tạo sau khi mount và gọi lại checkIdentities sau khi đăng nhập lại', async () => {
    // 1. Mount khi runtime chưa sẵn sàng → ban đầu SETTING_UP
    runtimeState.crypto = null;
    render(<Probe />);
    expect(screen.getByTestId('status')).toHaveTextContent('SETTING_UP');

    // 2. Runtime khởi tạo lần 1 → bump() đánh thức useSecretCrypto → ENCRYPTED
    const crypto1 = makeFakeCrypto([bobDevice]);
    const check1 = vi.spyOn(crypto1, 'checkIdentities');
    act(() => {
      runtimeState.crypto = crypto1;
      useE2eeStore.getState().setDevice('READY');
      useE2eeStore.getState().bump();
    });

    await waitFor(() => {
      expect(screen.getByTestId('status')).toHaveTextContent('ENCRYPTED');
    });
    expect(screen.getByTestId('devices')).toHaveTextContent('1');
    expect(check1).toHaveBeenCalledTimes(1);

    // 3. Đăng xuất rồi đăng nhập lại (tạo SecretCrypto mới) → phải gọi lại checkIdentities cho phiên mới
    const crypto2 = makeFakeCrypto([{ ...bobDevice, verified: true }]);
    const check2 = vi.spyOn(crypto2, 'checkIdentities');
    act(() => {
      runtimeState.crypto = null;
      useE2eeStore.getState().reset();
    });
    act(() => {
      runtimeState.crypto = crypto2;
      useE2eeStore.getState().setDevice('READY');
      useE2eeStore.getState().bump();
    });

    await waitFor(() => {
      expect(screen.getByTestId('status')).toHaveTextContent('VERIFIED');
    });
    expect(check2).toHaveBeenCalledTimes(1);
  });
});
