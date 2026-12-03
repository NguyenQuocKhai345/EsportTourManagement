import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '../../format-response/errors/error';
import {
  MatchStatus,
  RatingSource,
  UserStatus,
} from '../../generated/prisma/enums';
import {
  CreatePlayerGameProfileDto,
  UpdatePlayerGameProfileDto,
} from './dto/player-game-profile.dto';
import { calculateGameRating } from './game-rating-calculator';

const profileInclude = {
  game: {
    select: {
      id: true,
      name: true,
      slug: true,
      participationType: true,
      releaseDate: true,
    },
  },
  currentRank: true,
};

const withoutLegacyRating = (profile: any) => {
  if (!profile) return profile;
  const { legacyRating: _legacyRating, ...publicFields } = profile;
  return publicFields;
};

@Injectable()
export class PlayerGameProfilesService {
  constructor(private readonly prisma: PrismaService) {}

  async listMine(userId: number) {
    const profiles = await this.prisma.client.playerRating.findMany({
      where: { userId, isActive: true, gameRating: { not: null } },
      include: profileInclude,
      orderBy: { updatedAt: 'desc' },
    });
    return profiles.map(withoutLegacyRating);
  }

  async getMine(userId: number, gameId: number) {
    const profile = await this.prisma.client.playerRating.findFirst({
      where: { userId, gameId, isActive: true, gameRating: { not: null } },
      include: profileInclude,
    });
    if (!profile)
      throw new NotFoundException('Không tìm thấy Player Game Profile.');
    return withoutLegacyRating(profile);
  }

  async create(userId: number, dto: CreatePlayerGameProfileDto) {
    this.validateRequiredRatingInputs(dto);
    const game = await this.prisma.client.game.findFirst({
      where: { id: dto.gameId, isActive: true },
      include: { ratingConfig: true },
    });
    if (!game)
      throw new NotFoundException('Không tìm thấy game đang hoạt động.');
    const config = game.ratingConfig ?? {
      experienceCapYears: 10,
      matchesCap: 2000,
      formulaVersion: 'v1',
    };
    const experienceCapYears = this.resolveExperienceCap(game);
    this.validateYearsPlaying(dto.yearsPlaying, experienceCapYears);
    const rank = await this.getRank(dto.currentRankId, dto.gameId);
    if (dto.rankPoints != null && !rank)
      throw new BadRequestException('Rank Points yêu cầu chọn rank hiện tại.');
    const gameRating = calculateGameRating(
      { rankScore: rank?.rankScore, ...dto },
      { ...config, experienceCapYears },
    );

    return this.prisma.client.$transaction(async (tx: any) => {
      const existing = await tx.playerRating.findUnique({
        where: { userId_gameId: { userId, gameId: dto.gameId } },
      });
      if (existing?.isActive && existing.gameRating != null)
        throw new ConflictException(
          'Bạn đã có Player Game Profile cho game này.',
        );
      const profile = existing
        ? await tx.playerRating.update({
            where: { id: existing.id },
            data: this.profileData(
              dto,
              rank,
              gameRating,
              existing.systemRating ?? gameRating,
              true,
              existing.systemRatingUpdatedAt ?? new Date(),
            ),
            include: profileInclude,
          })
        : await tx.playerRating.create({
            data: {
              userId,
              gameId: dto.gameId,
              ...this.profileData(
                dto,
                rank,
                gameRating,
                gameRating,
                true,
                new Date(),
              ),
            },
            include: profileInclude,
          });
      if (existing?.systemRating == null) {
        await tx.ratingHistory.create({
          data: {
            playerRatingId: profile.id,
            previousRating: null,
            newRating: profile.systemRating,
            source: RatingSource.USER_PROVIDED,
            ratingScaleVersion: 1,
            reason:
              'System Rating khởi tạo từ Game Rating theo dữ liệu người chơi cung cấp.',
          },
        });
      }
      return withoutLegacyRating(profile);
    });
  }

  async update(
    userId: number,
    gameId: number,
    dto: UpdatePlayerGameProfileDto,
  ) {
    if (Object.keys(dto).length === 0) {
      throw new BadRequestException(
        'Cần cung cấp ít nhất một trường để cập nhật profile.',
      );
    }
    const existing = await this.getMine(userId, gameId);
    const inputs = { ...existing, ...dto };
    const rankId =
      dto.currentRankId === undefined
        ? existing.currentRankId ?? undefined
        : dto.currentRankId ?? undefined;
    const rank = await this.getRank(rankId, gameId);
    this.validateRequiredRatingInputs({
      currentRankId: rank?.id,
      yearsPlaying: inputs.yearsPlaying,
      matchesPlayed: inputs.matchesPlayed,
      winRate: inputs.winRate,
    });
    if (dto.rankPoints != null && !rank)
      throw new BadRequestException('Rank Points yêu cầu chọn rank hiện tại.');
    const game = await this.prisma.client.game.findUnique({
      where: { id: gameId },
      include: { ratingConfig: true },
    });
    if (!game) throw new NotFoundException('Không tìm thấy game.');
    const config = game.ratingConfig ?? {
      experienceCapYears: 10,
      matchesCap: 2000,
    };
    const experienceCapYears = this.resolveExperienceCap(game);
    this.validateYearsPlaying(inputs.yearsPlaying, experienceCapYears);
    const gameRating = calculateGameRating(
      { rankScore: rank?.rankScore, ...inputs },
      { ...config, experienceCapYears },
    );
    const now = new Date();
    const updated = await this.prisma.client.playerRating.update({
      where: { id: existing.id },
      data: {
        ...dto,
        rankPoints: rank ? dto.rankPoints ?? existing.rankPoints : null,
        rankSeason: rank ? dto.rankSeason ?? existing.rankSeason : null,
        gameRating,
        currentRankId: rank?.id ?? null,
        initialRank: rank?.name ?? null,
        rankUpdatedAt:
          dto.currentRankId !== undefined ||
          dto.rankPoints !== undefined ||
          dto.rankSeason !== undefined
            ? now
            : existing.rankUpdatedAt,
        gameRatingUpdatedAt: now,
      },
      include: profileInclude,
    });
    return withoutLegacyRating(updated);
  }

  async archive(userId: number, gameId: number) {
    const profile = await this.getMine(userId, gameId);
    await this.prisma.client.playerRating.update({
      where: { id: profile.id },
      data: { isActive: false },
    });
    return { archived: true };
  }

  async history(userId: number, gameId: number) {
    const profile = await this.getMine(userId, gameId);
    return this.prisma.client.ratingHistory.findMany({
      where: { playerRatingId: profile.id, ratingScaleVersion: 1 },
      orderBy: { createdAt: 'desc' },
    });
  }

  /** Called by a future match-result workflow after its result is verified. */
  async recordVerifiedSystemRating(
    playerRatingId: number,
    matchId: number,
    newRating: number,
    reason: string,
  ) {
    if (!Number.isFinite(newRating) || newRating < 0 || newRating > 100) {
      throw new BadRequestException(
        'System Rating phải nằm trong khoảng 0 đến 100.',
      );
    }
    return this.prisma.client.$transaction(async (tx: any) => {
      const profile = await tx.playerRating.findUnique({
        where: { id: playerRatingId },
      });
      if (!profile)
        throw new NotFoundException('Không tìm thấy Player Game Profile.');
      const match = await tx.match.findUnique({
        where: { id: matchId },
        include: {
          stage: { include: { category: { select: { gameId: true } } } },
        },
      });
      if (
        !match ||
        match.status !== MatchStatus.COMPLETED ||
        match.stage.category.gameId !== profile.gameId
      ) {
        throw new BadRequestException(
          'Chỉ kết quả trận đã hoàn tất thuộc đúng game mới được cập nhật System Rating.',
        );
      }
      const teamIds = [match.teamOneId, match.teamTwoId].filter(
        (teamId): teamId is number => teamId != null,
      );
      const participant = match.completedAt
        ? await tx.teamMember.findFirst({
            where: {
              userId: profile.userId,
              teamId: { in: teamIds },
              joinedAt: { lte: match.completedAt },
              OR: [{ leftAt: null }, { leftAt: { gte: match.completedAt } }],
            },
            select: { id: true },
          })
        : null;
      if (!participant)
        throw new BadRequestException(
          'Người chơi không thuộc hai đội trong trận đấu này.',
        );

      const updated = await tx.playerRating.update({
        where: { id: profile.id },
        data: { systemRating: newRating, systemRatingUpdatedAt: new Date() },
      });
      await tx.ratingHistory.create({
        data: {
          playerRatingId: profile.id,
          matchId,
          previousRating: profile.systemRating,
          newRating,
          source: RatingSource.MATCH_RESULT,
          ratingScaleVersion: 1,
          reason,
        },
      });
      return { systemRating: updated.systemRating, historyRecorded: true };
    });
  }

  async listPublic(playerId: number) {
    await this.ensurePublicPlayer(playerId);
    return this.prisma.client.playerRating.findMany({
      where: { userId: playerId, isActive: true, gameRating: { not: null } },
      select: {
        id: true,
        gameId: true,
        gameRating: true,
        systemRating: true,
        currentRank: true,
        rankPoints: true,
        rankSeason: true,
        rankUpdatedAt: true,
        gameAccountName: true,
        yearsPlaying: true,
        matchesPlayed: true,
        winRate: true,
        gameRatingUpdatedAt: true,
        systemRatingUpdatedAt: true,
        game: {
          select: {
            id: true,
            name: true,
            slug: true,
            participationType: true,
            releaseDate: true,
          },
        },
      },
      orderBy: { updatedAt: 'desc' },
    });
  }

  async getPublic(playerId: number, gameId: number) {
    await this.ensurePublicPlayer(playerId);
    const profile = await this.prisma.client.playerRating.findFirst({
      where: {
        userId: playerId,
        gameId,
        isActive: true,
        gameRating: { not: null },
      },
      select: {
        id: true,
        gameId: true,
        gameRating: true,
        systemRating: true,
        currentRank: true,
        rankPoints: true,
        rankSeason: true,
        rankUpdatedAt: true,
        gameAccountName: true,
        yearsPlaying: true,
        matchesPlayed: true,
        winRate: true,
        gameRatingUpdatedAt: true,
        systemRatingUpdatedAt: true,
        game: {
          select: {
            id: true,
            name: true,
            slug: true,
            participationType: true,
            releaseDate: true,
          },
        },
      },
    });
    if (!profile)
      throw new NotFoundException('Không tìm thấy Player Game Profile.');
    return profile;
  }

  private async ensurePublicPlayer(id: number) {
    const player = await this.prisma.client.user.findFirst({
      where: { id, status: UserStatus.ACTIVE, role: 'PLAYER' },
      select: { id: true },
    });
    if (!player) throw new NotFoundException('Không tìm thấy người chơi.');
  }

  private async getRank(rankId: number | null | undefined, gameId: number) {
    if (rankId == null) return null;
    const rank = await this.prisma.client.gameRank.findFirst({
      where: { id: rankId, gameId, isActive: true },
    });
    if (!rank)
      throw new BadRequestException(
        'Rank không tồn tại, không hoạt động hoặc thuộc game khác.',
      );
    return rank;
  }

  private resolveExperienceCap(game: {
    releaseDate?: Date | null;
    ratingConfig?: { experienceCapYears: number } | null;
  }) {
    if (!game.releaseDate) {
      return game.ratingConfig?.experienceCapYears ?? 10;
    }
    const age = getGameAgeInYears(game.releaseDate);
    if (age <= 0) {
      throw new BadRequestException(
        'Chưa thể tạo profile cho game chưa đến ngày phát hành.',
      );
    }
    return age;
  }

  private validateYearsPlaying(
    yearsPlaying: number | null | undefined,
    maxYears: number,
  ) {
    if (yearsPlaying != null && yearsPlaying > maxYears) {
      throw new BadRequestException(
        `Số năm chơi không được vượt tuổi đời game hiện tại (${(
          Math.floor(maxYears * 10000) / 10000
        ).toFixed(4)} năm).`,
      );
    }
  }

  private validateRequiredRatingInputs(input: {
    currentRankId?: number | null;
    yearsPlaying?: number | null;
    matchesPlayed?: number | null;
    winRate?: number | null;
  }) {
    if (
      input.currentRankId == null ||
      input.yearsPlaying == null ||
      input.matchesPlayed == null ||
      input.winRate == null
    ) {
      throw new BadRequestException(
        'Cáº§n cĂ³ rank hiá»‡n táº¡i, sá»‘ nÄƒm chÆ¡i, tá»•ng sá»‘ tráº­n vĂ  tá»· lá»‡ tháº¯ng Ä‘á»ƒ tĂ­nh Game Rating.',
      );
    }
  }

  private profileData(
    dto: CreatePlayerGameProfileDto,
    rank: any,
    gameRating: number,
    systemRating: number,
    active: boolean,
    systemRatingUpdatedAt: Date,
  ) {
    const now = new Date();
    return {
      currentRankId: rank?.id ?? null,
      initialRank: rank?.name ?? null,
      rankPoints: dto.rankPoints ?? null,
      rankSeason: dto.rankSeason ?? null,
      rankUpdatedAt: rank ? now : null,
      gameAccountName: dto.gameAccountName ?? null,
      gameAccountId: dto.gameAccountId ?? null,
      yearsPlaying: dto.yearsPlaying ?? null,
      matchesPlayed: dto.matchesPlayed ?? null,
      winRate: dto.winRate ?? null,
      gameRating,
      systemRating,
      isActive: active,
      gameRatingUpdatedAt: now,
      systemRatingUpdatedAt,
      lastCalculatedAt: now,
    };
  }
}

const DAYS_PER_YEAR = 365.2425;

export function getGameAgeInYears(releaseDate: Date, now = new Date()) {
  const releaseDay = Date.UTC(
    releaseDate.getUTCFullYear(),
    releaseDate.getUTCMonth(),
    releaseDate.getUTCDate(),
  );
  const currentDay = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
  );
  return Math.max(
    0,
    (currentDay - releaseDay) / (DAYS_PER_YEAR * 24 * 60 * 60 * 1000),
  );
}
