// server/src/modules/users/users.test.ts — unit test thuần cho users.service (kiến trúc §4.1, FR-USER-001..004)
import { UserStatus } from '@hustalo/shared';
import { Types } from 'mongoose';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '../../http/errors/app-error';
import { usersRepository, type UserRecord } from './users.repository';
import { toUserPublic, usersService } from './users.service';

const ME_ID = '6720a1b2c3d4e5f601234561';
const BOB_ID = '6720a1b2c3d4e5f601234562';
const CAROL_ID = '6720a1b2c3d4e5f601234563';
const DAVE_ID = '6720a1b2c3d4e5f601234564';

function makeUser(overrides: Partial<UserRecord> = {}): UserRecord {
  return {
    _id: new Types.ObjectId(ME_ID),
    email: 'alice@hust.edu.vn',
    username: 'alice',
    displayName: 'Nguyễn Ánh',
    avatarUrl: null,
    status: UserStatus.ACTIVE,
    privacy: { showLastSeen: true },
    createdAt: new Date('2026-11-01T00:00:00.000Z'),
    ...overrides,
  };
}

describe('users.service (FR-USER-001..004)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('create chuẩn hóa displayNameNormalized và ánh xạ E11000 email/username → 409 CONFLICT', async () => {
    const created = makeUser();
    const createSpy = vi.spyOn(usersRepository, 'create').mockResolvedValueOnce(created);

    await usersService.create({
      email: 'alice@hust.edu.vn',
      username: 'alice',
      passwordHash: 'hash',
      displayName: 'Nguyễn Ánh',
    });
    expect(createSpy).toHaveBeenCalledWith(expect.objectContaining({ displayNameNormalized: 'nguyen anh' }));

    const dupEmail = Object.assign(new Error('dup'), { code: 11000, keyPattern: { email: 1 } });
    createSpy.mockRejectedValueOnce(dupEmail);
    await expect(
      usersService.create({ email: 'a@b.c', username: 'u1', passwordHash: 'h', displayName: 'A' }),
    ).rejects.toMatchObject({ code: 'CONFLICT', details: { field: 'email' } });

    const dupUsername = Object.assign(new Error('dup'), { code: 11000, keyPattern: { username: 1 } });
    createSpy.mockRejectedValueOnce(dupUsername);
    await expect(
      usersService.create({ email: 'a@b.c', username: 'u1', passwordHash: 'h', displayName: 'A' }),
    ).rejects.toMatchObject({ code: 'CONFLICT', details: { field: 'username' } });
  });

  it('getMe và updateMe ném UNAUTHENTICATED khi không tìm thấy user; updateMe cập nhật displayNameNormalized và privacy', async () => {
    vi.spyOn(usersRepository, 'findById').mockResolvedValueOnce(null);
    await expect(usersService.getMe(ME_ID)).rejects.toBeInstanceOf(AppError);

    const updated = makeUser({ displayName: 'Đặng Hòa', privacy: { showLastSeen: false } });
    const updateSpy = vi.spyOn(usersRepository, 'updateProfile').mockResolvedValueOnce(updated);
    vi.spyOn(usersRepository, 'blockedIdsOf').mockResolvedValueOnce([new Types.ObjectId(BOB_ID)]);

    const me = await usersService.updateMe(ME_ID, { displayName: 'Đặng Hòa', privacy: { showLastSeen: false } });
    expect(updateSpy).toHaveBeenCalledWith(ME_ID, {
      displayName: 'Đặng Hòa',
      displayNameNormalized: 'dang hoa',
      'privacy.showLastSeen': false,
    });
    expect(me.blockedUserIds).toEqual([BOB_ID]);
    expect(me.privacy.showLastSeen).toBe(false);
  });

  it('search theo email chuẩn hóa chữ thường và loại bỏ chính mình + người đã chặn mình', async () => {
    const bob = makeUser({ _id: new Types.ObjectId(BOB_ID), email: 'bob@hust.edu.vn', username: 'bob' });
    vi.spyOn(usersRepository, 'blockerIdsOf').mockResolvedValueOnce([new Types.ObjectId(CAROL_ID)]);
    const emailSpy = vi.spyOn(usersRepository, 'findActiveByEmail').mockResolvedValueOnce([bob]);
    vi.spyOn(usersRepository, 'blockedAmong').mockResolvedValueOnce([BOB_ID]);

    const res = await usersService.search(ME_ID, 'Bob@HUST.edu.vn');
    expect(emailSpy).toHaveBeenCalledWith('bob@hust.edu.vn', [new Types.ObjectId(ME_ID), new Types.ObjectId(CAROL_ID)]);
    expect(res).toEqual([{ ...toUserPublic(bob), blockedByMe: true }]);
  });

  it('search tiền tố xếp hạng: username khớp chính xác → tiền tố username → tiền tố displayName và khử trùng', async () => {
    const exact = makeUser({ _id: new Types.ObjectId(BOB_ID), username: 'an', displayName: 'Zed' });
    const prefix = makeUser({ _id: new Types.ObjectId(CAROL_ID), username: 'anh.nt', displayName: 'Anh' });
    const byNameOnly = makeUser({ _id: new Types.ObjectId(DAVE_ID), username: 'dave', displayName: 'An Bình' });

    vi.spyOn(usersRepository, 'blockerIdsOf').mockResolvedValueOnce([]);
    const searchSpy = vi
      .spyOn(usersRepository, 'searchPrefix')
      .mockResolvedValueOnce([prefix, exact])
      .mockResolvedValueOnce([exact, byNameOnly]);
    vi.spyOn(usersRepository, 'blockedAmong').mockResolvedValueOnce([]);

    const res = await usersService.search(ME_ID, 'an');
    expect(searchSpy).toHaveBeenCalledTimes(2);
    expect(res.map((u) => u.id)).toEqual([BOB_ID, CAROL_ID, DAVE_ID]);
  });

  it('block và unblock từ chối tự thao tác với chính mình và từ chối user không tồn tại', async () => {
    await expect(usersService.block(ME_ID, ME_ID)).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(usersService.unblock(ME_ID, ME_ID)).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });

    vi.spyOn(usersRepository, 'exists').mockResolvedValueOnce(false).mockResolvedValueOnce(false);
    await expect(usersService.block(ME_ID, BOB_ID)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(usersService.unblock(ME_ID, BOB_ID)).rejects.toMatchObject({ code: 'NOT_FOUND' });

    vi.spyOn(usersRepository, 'exists').mockResolvedValueOnce(true);
    const blockSpy = vi.spyOn(usersRepository, 'block').mockResolvedValueOnce(undefined);
    await usersService.block(ME_ID, BOB_ID);
    expect(blockSpy).toHaveBeenCalledWith(ME_ID, BOB_ID);
  });

  it('getPrivacy, getPublicMany, listBlocked, blockedByMeAmong và blockersOf lọc ID hợp lệ và bỏ qua mảng rỗng', async () => {
    const privacySpy = vi.spyOn(usersRepository, 'presenceInfoMany');
    expect((await usersService.getPrivacy(['not-an-oid'])).size).toBe(0);
    expect(privacySpy).not.toHaveBeenCalled();

    const findManySpy = vi
      .spyOn(usersRepository, 'findManyByIds')
      .mockResolvedValueOnce([
        makeUser({ _id: new Types.ObjectId(BOB_ID), status: UserStatus.ACTIVE }),
        makeUser({ _id: new Types.ObjectId(CAROL_ID), status: UserStatus.LOCKED }),
      ]);
    const pubMap = await usersService.getPublicMany([BOB_ID, BOB_ID, CAROL_ID, 'bad-id']);
    expect(findManySpy).toHaveBeenCalledWith([BOB_ID, CAROL_ID]);
    expect(pubMap.get(BOB_ID)?.active).toBe(true);
    expect(pubMap.get(CAROL_ID)?.active).toBe(false);

    vi.spyOn(usersRepository, 'blockedIdsOf').mockResolvedValueOnce([
      new Types.ObjectId(CAROL_ID),
      new Types.ObjectId(BOB_ID),
    ]);
    findManySpy.mockResolvedValueOnce([makeUser({ _id: new Types.ObjectId(BOB_ID), username: 'bob' })]);
    const blocked = await usersService.listBlocked(ME_ID);
    expect(blocked.map((u) => u.id)).toEqual([BOB_ID]);

    expect(await usersService.blockedByMeAmong(ME_ID, [])).toEqual([]);
    expect(await usersService.blockersOf(ME_ID, [])).toEqual([]);
  });
});
