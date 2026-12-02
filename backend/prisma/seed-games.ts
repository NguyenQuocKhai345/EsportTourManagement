import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client';

type RankSeed = { code: string; name: string; tier: string; division?: string };
type GameSeed = {
  slug: string;
  name: string;
  description: string;
  participationType: 'TEAM' | 'SOLO';
  ranks: RankSeed[];
};

const slugify = (value: string) =>
  value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

const divisions = (tier: string, values: string[]) =>
  values.map((division) => ({
    code: `${slugify(tier)}-${slugify(division)}`,
    name: `${tier} ${division}`,
    tier,
    division,
  }));

const rankedTiers = (
  tiers: string[],
  divisionValues: string[] = [],
  apexTiers: string[] = [],
) =>
  tiers.flatMap((tier) =>
    apexTiers.includes(tier)
      ? [
          {
            code: slugify(tier),
            name: tier,
            tier,
          },
        ]
      : divisions(tier, divisionValues),
  );

const games: GameSeed[] = [
  {
    slug: 'league-of-legends',
    name: 'League of Legends',
    description: 'Trò chơi MOBA thi đấu theo đội.',
    participationType: 'TEAM',
    ranks: rankedTiers(
      [
        'Iron',
        'Bronze',
        'Silver',
        'Gold',
        'Platinum',
        'Emerald',
        'Diamond',
        'Master',
        'Grandmaster',
        'Challenger',
      ],
      ['IV', 'III', 'II', 'I'],
      ['Master', 'Grandmaster', 'Challenger'],
    ),
  },
  {
    slug: 'lien-quan-mobile',
    name: 'Liên Quân Mobile',
    description: 'Trò chơi MOBA di động thi đấu theo đội.',
    participationType: 'TEAM',
    ranks: [
      ...divisions('Đồng', ['3', '2', '1']),
      ...divisions('Bạc', ['3', '2', '1']),
      ...divisions('Vàng', ['4', '3', '2', '1']),
      ...divisions('Bạch Kim', ['5', '4', '3', '2', '1']),
      ...divisions('Kim Cương', ['5', '4', '3', '2', '1']),
      ...divisions('Tinh Anh', ['5', '4', '3', '2', '1']),
      { code: 'cao-thu', name: 'Cao Thủ', tier: 'Cao Thủ' },
      ...divisions('Đại Cao Thủ', ['IV', 'III', 'II', 'I']),
      { code: 'chien-tuong', name: 'Chiến Tướng', tier: 'Chiến Tướng' },
      { code: 'chien-than', name: 'Chiến Thần', tier: 'Chiến Thần' },
    ],
  },
  {
    slug: 'valorant',
    name: 'VALORANT',
    description: 'Trò chơi bắn súng chiến thuật thi đấu theo đội.',
    participationType: 'TEAM',
    ranks: rankedTiers(
      [
        'Iron',
        'Bronze',
        'Silver',
        'Gold',
        'Platinum',
        'Diamond',
        'Ascendant',
        'Immortal',
        'Radiant',
      ],
      ['1', '2', '3'],
      ['Radiant'],
    ),
  },
  {
    slug: 'free-fire',
    name: 'Free Fire',
    description: 'Trò chơi battle royale thi đấu theo đội.',
    participationType: 'TEAM',
    ranks: [
      'Bronze',
      'Silver',
      'Gold',
      'Platinum',
      'Diamond',
      'Heroic',
      'Master',
      'Grandmaster',
    ].map((tier) => ({
      code: slugify(tier),
      name: tier,
      tier,
    })),
  },
  {
    slug: 'fc-online',
    name: 'FC Online',
    description: 'Trò chơi bóng đá trực tuyến; loại hình giải đấu SOLO.',
    participationType: 'SOLO',
    ranks: [
      ...divisions('Nghiệp dư', ['3', '2', '1']),
      ...divisions('Bán chuyên', ['3', '2', '1']),
      ...divisions('Chuyên nghiệp', ['3', '2', '1']),
      ...divisions('Thế giới', ['3', '2', '1']),
      ...divisions('Bậc Thầy', ['3', '2', '1']),
      ...divisions('Tinh Anh', ['3', '2', '1']),
      ...['Huyền Thoại', 'Thách Đấu', 'Siêu Sao'].map((tier) => ({
        code: slugify(tier),
        name: tier,
        tier,
      })),
    ],
  },
];

async function main() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL is required to seed the game catalog.');
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error('This catalog seed is disabled in production.');
  }

  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString }),
  });

  try {
    await prisma.$transaction(
      async (tx) => {
        for (const gameSeed of games) {
          const { ranks, ...gameData } = gameSeed;
          const game = await tx.game.upsert({
            where: { slug: gameData.slug },
            create: gameData,
            update: { ...gameData, isActive: true },
          });

          // Keep historical rank rows and references, but mark ranks absent from
          // this catalog revision inactive before upserting the current catalog.
          await tx.gameRank.updateMany({
            where: { gameId: game.id },
            data: { isActive: false },
          });

          const denominator = Math.max(ranks.length - 1, 1);
          for (const [index, rank] of ranks.entries()) {
            const rankData = {
              gameId: game.id,
              ...rank,
              sortOrder: index + 1,
              // This is ETM's ordinal normalization, not an in-game score.
              rankScore: Math.round((index / denominator) * 100),
              isActive: true,
            };
            await tx.gameRank.upsert({
              where: { gameId_code: { gameId: game.id, code: rank.code } },
              create: rankData,
              update: rankData,
            });
          }
        }
      },
      { maxWait: 10_000, timeout: 60_000 },
    );
    console.info(`Seeded ${games.length} games and their rank catalogs.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error('Game catalog seed failed:', error);
  process.exitCode = 1;
});
