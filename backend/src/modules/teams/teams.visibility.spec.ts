import { NotFoundException } from '../../format-response/errors/error';
import {
  ParticipationType,
  Role,
  TeamStatus,
  TournamentStatus,
} from '../../generated/prisma/enums';
import { TeamsService } from './teams.service';

describe('TeamsService visibility rules', () => {
  function makePrismaMock() {
    const client = {
      category: { findUnique: jest.fn() },
      team: {
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
        findUnique: jest.fn(),
      },
      $transaction: jest.fn((ops: Promise<any>[]) => Promise.all(ops)),
    };
    return { prisma: { client } as any, client };
  }

  it('allows BTC organizer and ADMIN to list all team statuses in their category', async () => {
    const { prisma, client } = makePrismaMock();
    const service = new TeamsService(prisma);

    client.category.findUnique.mockResolvedValue({
      id: 10,
      participationType: ParticipationType.TEAM,
      tournament: { status: TournamentStatus.REGISTRATION_OPEN, organizerId: 2 },
    });

    await service.list(10, { page: 1, limit: 20 }, { id: 2, role: Role.BTC });
    expect(client.team.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { categoryId: 10 } }),
    );

    client.team.findMany.mockClear();
    await service.list(10, { page: 1, limit: 20 }, { id: 1, role: Role.ADMIN });
    expect(client.team.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { categoryId: 10 } }),
    );
  });

  it('includes DRAFT teams for other players when TEAM category is REGISTRATION_OPEN, plus own member/captain teams', async () => {
    const { prisma, client } = makePrismaMock();
    const service = new TeamsService(prisma);

    client.category.findUnique.mockResolvedValue({
      id: 10,
      participationType: ParticipationType.TEAM,
      tournament: { status: TournamentStatus.REGISTRATION_OPEN, organizerId: 2 },
    });

    await service.list(10, { page: 1, limit: 20 }, { id: 5, role: Role.PLAYER });
    expect(client.team.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          categoryId: 10,
          OR: [
            { status: TeamStatus.ACCEPTED },
            { status: TeamStatus.DRAFT },
            { captainId: 5 },
            { members: { some: { userId: 5, leftAt: null } } },
          ],
        },
      }),
    );
  });

  it('does not expose DRAFT teams to unrelated players for SOLO categories or closed registration', async () => {
    const { prisma, client } = makePrismaMock();
    const service = new TeamsService(prisma);

    client.category.findUnique.mockResolvedValueOnce({
      id: 11,
      participationType: ParticipationType.SOLO,
      tournament: { status: TournamentStatus.REGISTRATION_OPEN, organizerId: 2 },
    });
    await service.list(11, { page: 1, limit: 20 }, { id: 5, role: Role.PLAYER });
    expect(client.team.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: {
          categoryId: 11,
          OR: [
            { status: TeamStatus.ACCEPTED },
            { captainId: 5 },
            { members: { some: { userId: 5, leftAt: null } } },
          ],
        },
      }),
    );

    client.category.findUnique.mockResolvedValueOnce({
      id: 12,
      participationType: ParticipationType.TEAM,
      tournament: { status: TournamentStatus.REGISTRATION_CLOSED, organizerId: 2 },
    });
    await service.list(12, { page: 1, limit: 20 }, { id: 5, role: Role.PLAYER });
    expect(client.team.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: {
          categoryId: 12,
          OR: [
            { status: TeamStatus.ACCEPTED },
            { captainId: 5 },
            { members: { some: { userId: 5, leftAt: null } } },
          ],
        },
      }),
    );
  });

  it('enforces matching getById visibility for BTC, active member, other player on recruiting DRAFT, and hides PENDING from outsiders', async () => {
    const { prisma, client } = makePrismaMock();
    const service = new TeamsService(prisma);

    const draftTeam = {
      id: 50,
      captainId: 3,
      status: TeamStatus.DRAFT,
      category: { id: 10 },
      members: [{ user: { id: 3 } }, { user: { id: 4 } }],
    };
    const pendingTeam = { ...draftTeam, id: 51, status: TeamStatus.PENDING };

    client.category.findUnique.mockResolvedValue({
      id: 10,
      participationType: ParticipationType.TEAM,
      tournament: { status: TournamentStatus.REGISTRATION_OPEN, organizerId: 2 },
    });

    // Other player can view recruiting DRAFT team in open TEAM category
    client.team.findUnique.mockResolvedValueOnce(draftTeam);
    await expect(
      service.getById(50, { id: 9, role: Role.PLAYER }),
    ).resolves.toMatchObject({ id: 50, rosterCount: 2 });

    // BTC organizer can view PENDING team
    client.team.findUnique.mockResolvedValueOnce(pendingTeam);
    await expect(
      service.getById(51, { id: 2, role: Role.BTC }),
    ).resolves.toMatchObject({ id: 51 });

    // Active non-captain member can view PENDING team
    client.team.findUnique.mockResolvedValueOnce(pendingTeam);
    await expect(
      service.getById(51, { id: 4, role: Role.PLAYER }),
    ).resolves.toMatchObject({ id: 51 });

    // Unrelated player cannot view PENDING team
    client.team.findUnique.mockResolvedValueOnce(pendingTeam);
    await expect(
      service.getById(51, { id: 9, role: Role.PLAYER }),
    ).rejects.toThrow(NotFoundException);
  });
});
