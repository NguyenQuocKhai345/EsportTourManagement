import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client';
import { calculateGameRating } from '../src/modules/player-game-profiles/game-rating-calculator';

const MS_PER_DAY = 24 * 60 * 60 * 1000;

type GameSlug =
  | 'league-of-legends'
  | 'lien-quan-mobile'
  | 'valorant'
  | 'free-fire'
  | 'fc-online';

interface HistoryStepSpec {
  daysAgo: number;
  source: 'USER_PROVIDED' | 'MATCH_RESULT' | 'ADMIN_ADJUSTMENT';
  deltaFromInitial: number;
  reason: string;
}

interface PlayerPersonaSpec {
  email: string;
  phone: string;
  accountPrefix: string;
  label: string;
  games: GameSlug[];
  rankByGame: Partial<Record<GameSlug, string>>;
  yearsPlaying: number;
  matchesPlayed: number;
  winRate: number;
  gameRatingUpdatedDaysAgo: number;
  rankSeason: string;
  rankPoints: number;
  /**
   * History trajectory (ratingScaleVersion = 1) starting from initialRating
   * so systemRating diverges realistically from gameRating for AI001 testing.
   */
  initialSystemOffsetFromGameRating: number;
  historySteps: HistoryStepSpec[];
}

function daysAgoDate(nowMs: number, days: number): Date {
  return new Date(nowMs - days * MS_PER_DAY);
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function clamp100(value: number): number {
  return round2(Math.min(100, Math.max(0, value)));
}

const ALL_TEAM_GAMES: GameSlug[] = [
  'league-of-legends',
  'lien-quan-mobile',
  'valorant',
  'free-fire',
];

const ALL_GAMES: GameSlug[] = [...ALL_TEAM_GAMES, 'fc-online'];

/**
 * 9 demo players (player1..player9 from prisma/seed.ts) covering all AI001
 * rating-comparison test scenarios:
 * - Balanced fresh Game Rating + strong System Rating
 * - Strong System Rating higher than moderate Game Rating
 * - Stale high Game Rating with 0 verified matches (confidence drops, skill not penalized)
 * - Fresh Game Rating with limited old System Rating
 * - Large conflict (>20 pts) between Game Rating and System Rating
 * - Very high rank (useful for testing rankMax INELIGIBLE)
 * - Low rank improving steadily on system matches (useful for testing rankMin)
 * - Mixed MATCH_RESULT + ADMIN_ADJUSTMENT
 * - Deliberately missing Free Fire profile (for testing missing-profile block on join request)
 */
const DEMO_PERSONAS: PlayerPersonaSpec[] = [
  {
    email: 'player1@etm.demo',
    phone: '0900000003',
    accountPrefix: 'CapOne',
    label: 'Cân bằng (Game Rating mới + 8 trận xác thực)',
    games: ALL_GAMES,
    rankByGame: {
      'league-of-legends': 'diamond-iii',
      'lien-quan-mobile': 'tinh-anh-3',
      valorant: 'diamond-2',
      'free-fire': 'heroic',
      'fc-online': 'tinh-anh-2',
    },
    yearsPlaying: 4,
    matchesPlayed: 1100,
    winRate: 54.5,
    gameRatingUpdatedDaysAgo: 7,
    rankSeason: '2026 S2',
    rankPoints: 52,
    initialSystemOffsetFromGameRating: -4,
    historySteps: [
      { daysAgo: 75, source: 'USER_PROVIDED', deltaFromInitial: 0, reason: '[SEED] Khởi tạo System Rating từ hồ sơ game ban đầu.' },
      { daysAgo: 62, source: 'MATCH_RESULT', deltaFromInitial: 1.4, reason: '[SEED] Thắng trận vòng loại tuần 1.' },
      { daysAgo: 55, source: 'MATCH_RESULT', deltaFromInitial: 2.6, reason: '[SEED] Thắng trận vòng bảng lượt đi.' },
      { daysAgo: 46, source: 'MATCH_RESULT', deltaFromInitial: 1.8, reason: '[SEED] Thua sát nút trận BO3.' },
      { daysAgo: 38, source: 'MATCH_RESULT', deltaFromInitial: 3.1, reason: '[SEED] Thắng trận vòng bảng lượt về.' },
      { daysAgo: 29, source: 'MATCH_RESULT', deltaFromInitial: 4.5, reason: '[SEED] Thắng trận tứ kết.' },
      { daysAgo: 21, source: 'MATCH_RESULT', deltaFromInitial: 5.2, reason: '[SEED] Thắng trận bán kết.' },
      { daysAgo: 12, source: 'MATCH_RESULT', deltaFromInitial: 6.4, reason: '[SEED] Thắng giao hữu tính điểm hệ thống.' },
      { daysAgo: 5, source: 'MATCH_RESULT', deltaFromInitial: 7.5, reason: '[SEED] Thắng trận gần nhất với hiệu suất ổn định.' },
    ],
  },
  {
    email: 'player2@etm.demo',
    phone: '0900000004',
    accountPrefix: 'SysPro',
    label: 'System Rating mạnh hơn Game Rating (10 trận xác thực gần đây)',
    games: ALL_GAMES,
    rankByGame: {
      'league-of-legends': 'emerald-iii',
      'lien-quan-mobile': 'kim-cuong-1',
      valorant: 'platinum-2',
      'free-fire': 'diamond',
      'fc-online': 'bac-thay-1',
    },
    yearsPlaying: 3.5,
    matchesPlayed: 950,
    winRate: 53,
    gameRatingUpdatedDaysAgo: 50,
    rankSeason: '2026 S2',
    rankPoints: 35,
    initialSystemOffsetFromGameRating: 1,
    historySteps: [
      { daysAgo: 95, source: 'USER_PROVIDED', deltaFromInitial: 0, reason: '[SEED] Khởi tạo System Rating từ hồ sơ game ban đầu.' },
      { daysAgo: 80, source: 'MATCH_RESULT', deltaFromInitial: 2.0, reason: '[SEED] Thắng trận giải mùa thu #1.' },
      { daysAgo: 70, source: 'MATCH_RESULT', deltaFromInitial: 3.8, reason: '[SEED] Thắng trận giải mùa thu #2.' },
      { daysAgo: 61, source: 'MATCH_RESULT', deltaFromInitial: 5.5, reason: '[SEED] Thắng trận giải mùa thu #3.' },
      { daysAgo: 52, source: 'MATCH_RESULT', deltaFromInitial: 7.1, reason: '[SEED] Thắng trận giải mùa thu #4.' },
      { daysAgo: 44, source: 'MATCH_RESULT', deltaFromInitial: 6.4, reason: '[SEED] Thua trận gặp hạt giống số 1.' },
      { daysAgo: 35, source: 'MATCH_RESULT', deltaFromInitial: 8.6, reason: '[SEED] Thắng chuỗi playoff #1.' },
      { daysAgo: 26, source: 'MATCH_RESULT', deltaFromInitial: 10.2, reason: '[SEED] Thắng chuỗi playoff #2.' },
      { daysAgo: 18, source: 'MATCH_RESULT', deltaFromInitial: 11.4, reason: '[SEED] Thắng chung kết nhánh thắng.' },
      { daysAgo: 10, source: 'MATCH_RESULT', deltaFromInitial: 12.6, reason: '[SEED] Thắng trận mở màn mùa đông.' },
      { daysAgo: 4, source: 'MATCH_RESULT', deltaFromInitial: 14.0, reason: '[SEED] Thắng trận gần nhất, MVP đội hình.' },
    ],
  },
  {
    email: 'player3@etm.demo',
    phone: '0900000005',
    accountPrefix: 'OldHigh',
    label: 'Game Rating cao nhưng CŨ (160 ngày), 0 trận hệ thống',
    games: ALL_GAMES,
    rankByGame: {
      'league-of-legends': 'diamond-i',
      'lien-quan-mobile': 'cao-thu',
      valorant: 'ascendant-2',
      'free-fire': 'master',
      'fc-online': 'huyen-thoai',
    },
    yearsPlaying: 5,
    matchesPlayed: 1500,
    winRate: 58,
    gameRatingUpdatedDaysAgo: 160,
    rankSeason: '2026 S1',
    rankPoints: 84,
    initialSystemOffsetFromGameRating: -6.5,
    historySteps: [
      {
        daysAgo: 160,
        source: 'USER_PROVIDED',
        deltaFromInitial: 0,
        reason: '[SEED] Khởi tạo System Rating khi tạo hồ sơ cũ; chưa có trận xác thực trên hệ thống.',
      },
    ],
  },
  {
    email: 'player4@etm.demo',
    phone: '0900000006',
    accountPrefix: 'FreshGrind',
    label: 'Game Rating RẤT MỚI (3 ngày), System Rating ít trận và cũ',
    games: ALL_GAMES,
    rankByGame: {
      'league-of-legends': 'diamond-iii',
      'lien-quan-mobile': 'tinh-anh-1',
      valorant: 'diamond-3',
      'free-fire': 'heroic',
      'fc-online': 'tinh-anh-2',
    },
    yearsPlaying: 3,
    matchesPlayed: 1200,
    winRate: 57.5,
    gameRatingUpdatedDaysAgo: 3,
    rankSeason: '2026 S2',
    rankPoints: 68,
    initialSystemOffsetFromGameRating: -10,
    historySteps: [
      { daysAgo: 150, source: 'USER_PROVIDED', deltaFromInitial: 0, reason: '[SEED] Khởi tạo System Rating từ mùa trước.' },
      { daysAgo: 135, source: 'MATCH_RESULT', deltaFromInitial: 1.5, reason: '[SEED] Thắng 1 trận vòng loại cũ.' },
      { daysAgo: 125, source: 'MATCH_RESULT', deltaFromInitial: 2.2, reason: '[SEED] Hoàn thành trận đấu cũ trên hệ thống.' },
    ],
  },
  {
    email: 'player5@etm.demo',
    phone: '0900000007',
    accountPrefix: 'GapCheck',
    label: 'Chênh lệch lớn (>20đ) giữa Game Rating mới và System Rating thực tế',
    games: ALL_GAMES,
    rankByGame: {
      'league-of-legends': 'master',
      'lien-quan-mobile': 'cao-thu',
      valorant: 'immortal-1',
      'free-fire': 'master',
      'fc-online': 'thach-dau',
    },
    yearsPlaying: 4.5,
    matchesPlayed: 1600,
    winRate: 60,
    gameRatingUpdatedDaysAgo: 5,
    rankSeason: '2026 S2',
    rankPoints: 120,
    initialSystemOffsetFromGameRating: -12,
    historySteps: [
      { daysAgo: 65, source: 'USER_PROVIDED', deltaFromInitial: 0, reason: '[SEED] Khởi tạo System Rating.' },
      { daysAgo: 56, source: 'MATCH_RESULT', deltaFromInitial: -2.0, reason: '[SEED] Thua trận vòng bảng #1.' },
      { daysAgo: 48, source: 'MATCH_RESULT', deltaFromInitial: -4.2, reason: '[SEED] Thua trận vòng bảng #2.' },
      { daysAgo: 40, source: 'MATCH_RESULT', deltaFromInitial: -6.5, reason: '[SEED] Thua trận vòng bảng #3.' },
      { daysAgo: 32, source: 'MATCH_RESULT', deltaFromInitial: -5.5, reason: '[SEED] Thắng trận giao hữu.' },
      { daysAgo: 25, source: 'MATCH_RESULT', deltaFromInitial: -8.0, reason: '[SEED] Thua trận loại trực tiếp.' },
      { daysAgo: 18, source: 'MATCH_RESULT', deltaFromInitial: -10.1, reason: '[SEED] Thua trận xếp hạng hệ thống.' },
      { daysAgo: 11, source: 'MATCH_RESULT', deltaFromInitial: -12.0, reason: '[SEED] Thua liên tiếp tại giải đấu.' },
      { daysAgo: 4, source: 'MATCH_RESULT', deltaFromInitial: -14.5, reason: '[SEED] System Rating giảm sâu so với hồ sơ tự khai báo.' },
    ],
  },
  {
    email: 'player6@etm.demo',
    phone: '0900000008',
    accountPrefix: 'ApexAce',
    label: 'Rank rất cao (test vượt rankMax INELIGIBLE)',
    games: ALL_GAMES,
    rankByGame: {
      'league-of-legends': 'grandmaster',
      'lien-quan-mobile': 'chien-than',
      valorant: 'radiant',
      'free-fire': 'grandmaster',
      'fc-online': 'sieu-sao',
    },
    yearsPlaying: 5.5,
    matchesPlayed: 1950,
    winRate: 63,
    gameRatingUpdatedDaysAgo: 4,
    rankSeason: '2026 S2',
    rankPoints: 480,
    initialSystemOffsetFromGameRating: -5,
    historySteps: [
      { daysAgo: 70, source: 'USER_PROVIDED', deltaFromInitial: 0, reason: '[SEED] Khởi tạo System Rating.' },
      { daysAgo: 60, source: 'MATCH_RESULT', deltaFromInitial: 1.0, reason: '[SEED] Thắng trận giải đấu mở rộng #1.' },
      { daysAgo: 50, source: 'MATCH_RESULT', deltaFromInitial: 1.8, reason: '[SEED] Thắng trận giải đấu mở rộng #2.' },
      { daysAgo: 40, source: 'MATCH_RESULT', deltaFromInitial: 2.5, reason: '[SEED] Thắng trận giải đấu mở rộng #3.' },
      { daysAgo: 30, source: 'MATCH_RESULT', deltaFromInitial: 3.1, reason: '[SEED] Thắng trận giải đấu mở rộng #4.' },
      { daysAgo: 22, source: 'MATCH_RESULT', deltaFromInitial: 2.4, reason: '[SEED] Thua sát nút trận chung kết.' },
      { daysAgo: 15, source: 'MATCH_RESULT', deltaFromInitial: 3.3, reason: '[SEED] Thắng trận phục thù.' },
      { daysAgo: 9, source: 'MATCH_RESULT', deltaFromInitial: 4.0, reason: '[SEED] Thắng trận bán kết mùa đông.' },
      { daysAgo: 3, source: 'MATCH_RESULT', deltaFromInitial: 4.6, reason: '[SEED] Duy trì phong độ nhóm đầu hệ thống.' },
    ],
  },
  {
    email: 'player7@etm.demo',
    phone: '0900000009',
    accountPrefix: 'RookieUp',
    label: 'Rank thấp đang tiến bộ (test rankMin hoặc tăng trưởng System Rating)',
    games: ALL_GAMES,
    rankByGame: {
      'league-of-legends': 'silver-ii',
      'lien-quan-mobile': 'bac-1',
      valorant: 'silver-2',
      'free-fire': 'silver',
      'fc-online': 'chuyen-nghiep-1',
    },
    yearsPlaying: 1.5,
    matchesPlayed: 260,
    winRate: 49.5,
    gameRatingUpdatedDaysAgo: 14,
    rankSeason: '2026 S2',
    rankPoints: 18,
    initialSystemOffsetFromGameRating: 1.5,
    historySteps: [
      { daysAgo: 45, source: 'USER_PROVIDED', deltaFromInitial: 0, reason: '[SEED] Khởi tạo System Rating cho người chơi mới.' },
      { daysAgo: 36, source: 'MATCH_RESULT', deltaFromInitial: 2.2, reason: '[SEED] Thắng trận giải phong trào #1.' },
      { daysAgo: 28, source: 'MATCH_RESULT', deltaFromInitial: 4.1, reason: '[SEED] Thắng trận giải phong trào #2.' },
      { daysAgo: 20, source: 'MATCH_RESULT', deltaFromInitial: 5.8, reason: '[SEED] Thắng trận giải phong trào #3.' },
      { daysAgo: 12, source: 'MATCH_RESULT', deltaFromInitial: 7.4, reason: '[SEED] Thắng trận giải phong trào #4.' },
      { daysAgo: 6, source: 'MATCH_RESULT', deltaFromInitial: 9.0, reason: '[SEED] Phong độ cải thiện rõ rệt trên hệ thống.' },
    ],
  },
  {
    email: 'player8@etm.demo',
    phone: '0900000010',
    accountPrefix: 'FlexMod',
    label: 'Có MATCH_RESULT + ADMIN_ADJUSTMENT (bằng chứng mức trung bình)',
    games: ALL_GAMES,
    rankByGame: {
      'league-of-legends': 'platinum-i',
      'lien-quan-mobile': 'kim-cuong-3',
      valorant: 'diamond-1',
      'free-fire': 'platinum',
      'fc-online': 'the-gioi-2',
    },
    yearsPlaying: 3,
    matchesPlayed: 750,
    winRate: 52.5,
    gameRatingUpdatedDaysAgo: 20,
    rankSeason: '2026 S2',
    rankPoints: 44,
    initialSystemOffsetFromGameRating: 0,
    historySteps: [
      { daysAgo: 60, source: 'USER_PROVIDED', deltaFromInitial: 0, reason: '[SEED] Khởi tạo System Rating.' },
      { daysAgo: 42, source: 'MATCH_RESULT', deltaFromInitial: 1.8, reason: '[SEED] Thắng trận vòng loại #1.' },
      { daysAgo: 30, source: 'MATCH_RESULT', deltaFromInitial: 3.4, reason: '[SEED] Thắng trận vòng loại #2.' },
      { daysAgo: 18, source: 'MATCH_RESULT', deltaFromInitial: 4.9, reason: '[SEED] Thắng trận vòng bảng.' },
      { daysAgo: 8, source: 'ADMIN_ADJUSTMENT', deltaFromInitial: 6.8, reason: '[SEED] BTC/Admin điều chỉnh xác minh thành tích giải ngoại khóa.' },
    ],
  },
  {
    email: 'player9@etm.demo',
    phone: '0900000011',
    accountPrefix: 'NoFFTest',
    label: 'Cố tình KHÔNG có profile Free Fire (dễ test lỗi thiếu profile khi xin vào đội Free Fire)',
    games: ['league-of-legends', 'valorant', 'fc-online'],
    rankByGame: {
      'league-of-legends': 'gold-ii',
      valorant: 'gold-3',
      'fc-online': 'the-gioi-2',
    },
    yearsPlaying: 2,
    matchesPlayed: 420,
    winRate: 51,
    gameRatingUpdatedDaysAgo: 10,
    rankSeason: '2026 S2',
    rankPoints: 25,
    initialSystemOffsetFromGameRating: 3.5,
    historySteps: [
      { daysAgo: 40, source: 'USER_PROVIDED', deltaFromInitial: 0, reason: '[SEED] Khởi tạo System Rating.' },
      { daysAgo: 25, source: 'MATCH_RESULT', deltaFromInitial: 2.0, reason: '[SEED] Thắng trận vòng bảng.' },
      { daysAgo: 15, source: 'MATCH_RESULT', deltaFromInitial: 3.6, reason: '[SEED] Thắng trận lượt về.' },
      { daysAgo: 7, source: 'MATCH_RESULT', deltaFromInitial: 5.1, reason: '[SEED] Thắng trận gần nhất.' },
    ],
  },
];

export async function seedDemoPlayerProfiles(prisma: PrismaClient) {
  const nowMs = Date.now();

  const users = await prisma.user.findMany({
    where: { email: { in: DEMO_PERSONAS.map((p) => p.email) } },
    select: { id: true, email: true, phone: true, name: true },
  });
  const userByEmail = new Map(users.map((u) => [u.email, u]));

  const games = await prisma.game.findMany({
    where: { slug: { in: ALL_GAMES } },
    include: {
      ratingConfig: true,
      ranks: {
        where: { isActive: true },
        select: { id: true, code: true, name: true, rankScore: true },
      },
    },
  });
  const gameBySlug = new Map(games.map((g) => [g.slug as GameSlug, g]));

  let profilesUpserted = 0;
  let historyRowsCreated = 0;
  const skippedGames = new Set<string>();

  await prisma.$transaction(
    async (tx) => {
      for (const persona of DEMO_PERSONAS) {
        const user = userByEmail.get(persona.email);
        if (!user) continue;

        for (const gameSlug of persona.games) {
          const game = gameBySlug.get(gameSlug);
          if (!game || game.ranks.length === 0) {
            skippedGames.add(gameSlug);
            continue;
          }

          const rankCode = persona.rankByGame[gameSlug];
          const rank =
            game.ranks.find((r) => r.code === rankCode) ??
            game.ranks[Math.floor(game.ranks.length / 2)];

          const experienceCapYears = game.ratingConfig?.experienceCapYears ?? 10;
          const matchesCap = game.ratingConfig?.matchesCap ?? 2000;
          const yearsPlaying = Math.min(
            persona.yearsPlaying,
            Math.max(0.5, Math.floor(experienceCapYears * 10) / 10),
          );

          const gameRating = calculateGameRating(
            {
              rankScore: rank.rankScore,
              yearsPlaying,
              matchesPlayed: persona.matchesPlayed,
              winRate: persona.winRate,
            },
            { experienceCapYears, matchesCap },
          );

          const initialSystemRating = clamp100(
            gameRating + persona.initialSystemOffsetFromGameRating,
          );

          // Build sequential RatingHistory trajectory (oldest -> newest)
          const sortedSteps = [...persona.historySteps].sort(
            (a, b) => b.daysAgo - a.daysAgo,
          );
          let previousRating: number | null = null;
          let latestSystemRating = initialSystemRating;
          let latestSystemUpdatedAt = daysAgoDate(
            nowMs,
            persona.gameRatingUpdatedDaysAgo,
          );

          const historyRecords = sortedSteps.map((step) => {
            const newRating = clamp100(
              initialSystemRating + step.deltaFromInitial,
            );
            const createdAt = daysAgoDate(nowMs, step.daysAgo);
            const row = {
              previousRating,
              newRating,
              source: step.source,
              ratingScaleVersion: 1,
              reason: step.reason,
              createdAt,
            };
            previousRating = newRating;
            latestSystemRating = newRating;
            latestSystemUpdatedAt = createdAt;
            return row;
          });

          const gameRatingUpdatedAt = daysAgoDate(
            nowMs,
            persona.gameRatingUpdatedDaysAgo,
          );

          const profile = await tx.playerRating.upsert({
            where: {
              userId_gameId: { userId: user.id, gameId: game.id },
            },
            create: {
              userId: user.id,
              gameId: game.id,
              legacyRating: Math.round(latestSystemRating * 20),
              gameRating,
              systemRating: latestSystemRating,
              currentRankId: rank.id,
              initialRank: rank.name,
              rankPoints: persona.rankPoints,
              rankSeason: persona.rankSeason,
              rankUpdatedAt: gameRatingUpdatedAt,
              gameAccountName: `${persona.accountPrefix}_${gameSlug.split('-')[0].toUpperCase()}`,
              gameAccountId: `${persona.accountPrefix}#${user.id}`,
              yearsPlaying,
              matchesPlayed: persona.matchesPlayed,
              winRate: persona.winRate,
              isActive: true,
              gameRatingUpdatedAt,
              systemRatingUpdatedAt: latestSystemUpdatedAt,
              lastCalculatedAt: latestSystemUpdatedAt,
            },
            update: {
              gameRating,
              systemRating: latestSystemRating,
              currentRankId: rank.id,
              initialRank: rank.name,
              rankPoints: persona.rankPoints,
              rankSeason: persona.rankSeason,
              rankUpdatedAt: gameRatingUpdatedAt,
              gameAccountName: `${persona.accountPrefix}_${gameSlug.split('-')[0].toUpperCase()}`,
              gameAccountId: `${persona.accountPrefix}#${user.id}`,
              yearsPlaying,
              matchesPlayed: persona.matchesPlayed,
              winRate: persona.winRate,
              isActive: true,
              gameRatingUpdatedAt,
              systemRatingUpdatedAt: latestSystemUpdatedAt,
              lastCalculatedAt: latestSystemUpdatedAt,
            },
            select: { id: true },
          });
          profilesUpserted += 1;

          // Replace only previously seeded scale-v1 history rows so reruns are idempotent
          await tx.ratingHistory.deleteMany({
            where: {
              playerRatingId: profile.id,
              ratingScaleVersion: 1,
              reason: { startsWith: '[SEED]' },
            },
          });

          if (historyRecords.length > 0) {
            await tx.ratingHistory.createMany({
              data: historyRecords.map((row) => ({
                playerRatingId: profile.id,
                ...row,
              })),
            });
            historyRowsCreated += historyRecords.length;
          }
        }
      }
    },
    { maxWait: 10_000, timeout: 60_000 },
  );

  if (skippedGames.size > 0) {
    console.warn(
      `Skipped games without seeded ranks (${[...skippedGames].join(', ')}). Run "npm run seed:games" first if needed.`,
    );
  }
  console.info(
    `Seeded ${profilesUpserted} demo player game profiles and ${historyRowsCreated} rating history records (scale v1).`,
  );
}

async function main() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL is required to seed demo player profiles.');
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Demo profile seed must not be run in production.');
  }

  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString }),
  });

  try {
    await seedDemoPlayerProfiles(prisma);
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error('Demo player profiles seed failed:', error);
    process.exitCode = 1;
  });
}
