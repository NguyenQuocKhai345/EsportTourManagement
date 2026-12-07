import { BadRequestException } from '../../format-response/errors/error';
import {
  ParticipationType,
  Role,
  TeamJoinRequestStatus,
  TeamStatus,
  TournamentStatus,
  UserStatus,
} from '../../generated/prisma/enums';
import { TeamsService } from './teams.service';

describe('TeamsService submitJoinRequest profile requirement', () => {
  const playerActor = {
    id: 10,
    role: Role.PLAYER,
    status: UserStatus.ACTIVE,
  };

  function makePrismaMock() {
    const tx = {
      team: { findUnique: jest.fn() },
      $queryRaw: jest.fn().mockResolvedValue([{ id: 12 }]),
      user: { findUnique: jest.fn() },
      playerRating: { findUnique: jest.fn() },
      teamMember: { findFirst: jest.fn() },
      teamJoinRequest: {
        findFirst: jest.fn(),
        create: jest.fn(),
      },
    };
    const client = {
      $transaction: jest.fn((cb: any) => cb(tx)),
    };
    return { prisma: { client } as any, tx };
  }

  function setupOpenTeam(tx: any) {
    tx.team.findUnique
      .mockResolvedValueOnce({ id: 50, categoryId: 12 })
      .mockResolvedValueOnce({
        id: 50,
        categoryId: 12,
        status: TeamStatus.DRAFT,
        category: {
          gameId: 4,
          participationType: ParticipationType.TEAM,
          game: { id: 4, name: 'Free Fire' },
          tournament: { status: TournamentStatus.REGISTRATION_OPEN },
        },
      });
    tx.user.findUnique.mockResolvedValue({
      id: 10,
      role: Role.PLAYER,
      status: UserStatus.ACTIVE,
    });
  }

  it('rejects join request with clear Vietnamese guidance when player has no game profile', async () => {
    const { prisma, tx } = makePrismaMock();
    setupOpenTeam(tx);
    tx.playerRating.findUnique.mockResolvedValue(null);

    const service = new TeamsService(prisma);
    await expect(
      service.submitJoinRequest(50, playerActor, { message: 'xin vào đội' }),
    ).rejects.toThrow(
      new BadRequestException(
        'Bạn chưa tạo profile cho tựa game Free Fire, vui lòng cập nhật thông tin ở mục Hồ sơ Game trước khi gửi yêu cầu tham gia đội.',
      ),
    );
    expect(tx.teamJoinRequest.create).not.toHaveBeenCalled();
  });

  it('rejects join request when player game profile is archived (isActive = false)', async () => {
    const { prisma, tx } = makePrismaMock();
    setupOpenTeam(tx);
    tx.playerRating.findUnique.mockResolvedValue({ id: 99, isActive: false });

    const service = new TeamsService(prisma);
    await expect(
      service.submitJoinRequest(50, playerActor, { message: 'xin vào đội' }),
    ).rejects.toThrow(BadRequestException);
    expect(tx.teamJoinRequest.create).not.toHaveBeenCalled();
  });

  it('allows join request when player has an active game profile for the category game', async () => {
    const { prisma, tx } = makePrismaMock();
    setupOpenTeam(tx);
    tx.playerRating.findUnique.mockResolvedValue({ id: 99, isActive: true });
    tx.teamMember.findFirst.mockResolvedValue(null);
    tx.teamJoinRequest.findFirst.mockResolvedValue(null);
    tx.teamJoinRequest.create.mockResolvedValue({
      id: 700,
      teamId: 50,
      userId: 10,
      message: 'xin vào đội',
      status: TeamJoinRequestStatus.PENDING,
      createdAt: new Date('2026-12-07T16:30:00.000Z'),
    });

    const service = new TeamsService(prisma);
    const created = await service.submitJoinRequest(50, playerActor, {
      message: 'xin vào đội',
    });
    expect(created.id).toBe(700);
    expect(tx.teamJoinRequest.create).toHaveBeenCalledTimes(1);
  });
});
