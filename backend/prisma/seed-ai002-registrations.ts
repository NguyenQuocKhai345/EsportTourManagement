import 'dotenv/config';
import * as argon2 from 'argon2';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client';
import { calculateGameRating } from '../src/modules/player-game-profiles/game-rating-calculator';

const AI002_DEMO_BASE = 910_000;
const aid = (offset: number) => AI002_DEMO_BASE + offset;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Idempotent demo seed for AI002 (Category-level Registration Review & Ranking):
 * - Creates Tournament #910001 (REGISTRATION_OPEN, owned by organizer@etm.demo)
 * - Category #910101 (LoL TEAM, Gold IV..Master, maxTeams = 3):
 *     - 1 ACCEPTED team (occupying 1/3 slots, sets benchmark)
 *     - 4 PENDING teams that ALL pass hard eligibility checks, competing for 2 remaining slots
 *       with distinct soft-rule completeness, rating reliability/anomaly, and schedule-risk profiles
 *     - 3 CategoryEligibilityRules + 2 processed RuleDocuments (4 RuleChunks)
 * - Category #910102 (FC Online SOLO, maxTeams = 8):
 *     - 2 PENDING SOLO registrations to test AI002 on SOLO categories as well
 */
export async function seedAi002DemoRegistrations(prisma: PrismaClient) {
  const organizer = await prisma.user.findUnique({
    where: { email: 'organizer@etm.demo' },
    select: { id: true },
  });
  if (!organizer) {
    console.warn(
      '[seed-ai002] Không tìm thấy organizer@etm.demo. Hãy chạy "npm run seed" trước.',
    );
    return;
  }

  const basePlayerEmails = Array.from(
    { length: 9 },
    (_, i) => `player${i + 1}@etm.demo`,
  );
  const existingPlayers = await prisma.user.findMany({
    where: { email: { in: basePlayerEmails } },
    select: { id: true, email: true },
  });
  const playerByEmail = new Map(
    existingPlayers.map((user) => [user.email, user.id]),
  );
  if (playerByEmail.size < 9) {
    console.warn(
      '[seed-ai002] Chưa đủ 9 tài khoản player1..player9@etm.demo. Hãy chạy "npm run seed" trước.',
    );
    return;
  }

  const games = await prisma.game.findMany({
    where: {
      slug: { in: ['league-of-legends', 'fc-online'] },
    },
    include: {
      ratingConfig: true,
      ranks: {
        where: { isActive: true },
        select: { id: true, code: true, name: true, rankScore: true },
      },
    },
  });
  const gameBySlug = new Map(games.map((game) => [game.slug, game]));
  const lolGame = gameBySlug.get('league-of-legends');
  const fcoGame = gameBySlug.get('fc-online');

  if (!lolGame || !fcoGame) {
    console.warn(
      '[seed-ai002] Thiếu game catalog (league-of-legends / fc-online). Hãy chạy "npm run seed:games" trước.',
    );
    return;
  }

  const lolGoldIv = lolGame.ranks.find((r) => r.code === 'gold-iv')?.id ?? null;
  const lolMaster = lolGame.ranks.find((r) => r.code === 'master')?.id ?? null;

  const nowMs = Date.now();
  const daysFromNow = (days: number) => new Date(nowMs + days * MS_PER_DAY);
  const password = await argon2.hash('Demo@123456');

  const tournamentId = aid(1);
  const catLolId = aid(101);
  const catFcoId = aid(102);

  await prisma.$transaction(
    async (tx) => {
      // 0. Ensure 3 extra demo players (player10..player12) with valid LoL profiles
      //    so 1 ACCEPTED team + 4 competing PENDING teams have zero overlap in the same category.
      const extraPlayers = [
        {
          id: aid(10),
          name: 'Người chơi 10',
          email: 'player10@etm.demo',
          phone: '0900000014',
          lolRankCode: 'emerald-ii',
          yearsPlaying: 3.5,
          matchesPlayed: 880,
          winRate: 53.5,
          systemOffset: 2.5,
          verifiedMatches: 6,
        },
        {
          id: aid(11),
          name: 'Người chơi 11',
          email: 'player11@etm.demo',
          phone: '0900000015',
          lolRankCode: 'platinum-ii',
          yearsPlaying: 3,
          matchesPlayed: 700,
          winRate: 52,
          systemOffset: 1.5,
          verifiedMatches: 5,
        },
        {
          id: aid(12),
          name: 'Người chơi 12',
          email: 'player12@etm.demo',
          phone: '0900000016',
          lolRankCode: 'platinum-i',
          yearsPlaying: 2.5,
          matchesPlayed: 620,
          winRate: 51.5,
          systemOffset: 0.5,
          verifiedMatches: 4,
        },
      ];

      for (const spec of extraPlayers) {
        const user = await tx.user.upsert({
          where: { email: spec.email },
          create: {
            id: spec.id,
            name: spec.name,
            email: spec.email,
            phone: spec.phone,
            password,
            role: 'PLAYER',
            status: 'ACTIVE',
          },
          update: {
            status: 'ACTIVE',
          },
          select: { id: true, email: true },
        });
        playerByEmail.set(user.email, user.id);

        const rank =
          lolGame.ranks.find((r) => r.code === spec.lolRankCode) ??
          lolGame.ranks[Math.floor(lolGame.ranks.length / 2)];
        const expCap = lolGame.ratingConfig?.experienceCapYears ?? 10;
        const matchesCap = lolGame.ratingConfig?.matchesCap ?? 2000;
        const gameRating = calculateGameRating(
          {
            rankScore: rank.rankScore,
            yearsPlaying: Math.min(spec.yearsPlaying, expCap),
            matchesPlayed: spec.matchesPlayed,
            winRate: spec.winRate,
          },
          { experienceCapYears: expCap, matchesCap },
        );
        const systemRating = round2(
          Math.min(100, Math.max(0, gameRating + spec.systemOffset)),
        );
        const updatedAt = daysFromNow(-8);

        const profile = await tx.playerRating.upsert({
          where: {
            userId_gameId: { userId: user.id, gameId: lolGame.id },
          },
          create: {
            userId: user.id,
            gameId: lolGame.id,
            legacyRating: Math.round(systemRating * 20),
            gameRating,
            systemRating,
            currentRankId: rank.id,
            initialRank: rank.name,
            rankPoints: 40,
            rankSeason: '2026 S2',
            rankUpdatedAt: updatedAt,
            gameAccountName: `DemoLoL_${user.id}`,
            gameAccountId: `DemoLoL#${user.id}`,
            yearsPlaying: spec.yearsPlaying,
            matchesPlayed: spec.matchesPlayed,
            winRate: spec.winRate,
            isActive: true,
            gameRatingUpdatedAt: updatedAt,
            systemRatingUpdatedAt: daysFromNow(-5),
            lastCalculatedAt: daysFromNow(-5),
          },
          update: {
            gameRating,
            systemRating,
            currentRankId: rank.id,
            isActive: true,
            gameRatingUpdatedAt: updatedAt,
            systemRatingUpdatedAt: daysFromNow(-5),
          },
          select: { id: true },
        });

        await tx.ratingHistory.deleteMany({
          where: {
            playerRatingId: profile.id,
            reason: { startsWith: '[SEED-AI002]' },
          },
        });
        const historyRows = [
          {
            playerRatingId: profile.id,
            previousRating: null,
            newRating: gameRating,
            source: 'USER_PROVIDED' as const,
            ratingScaleVersion: 1,
            reason: '[SEED-AI002] Khởi tạo System Rating.',
            createdAt: daysFromNow(-60),
          },
          ...Array.from({ length: spec.verifiedMatches }, (_, idx) => ({
            playerRatingId: profile.id,
            previousRating: round2(
              gameRating + (spec.systemOffset * idx) / spec.verifiedMatches,
            ),
            newRating: round2(
              gameRating +
                (spec.systemOffset * (idx + 1)) / spec.verifiedMatches,
            ),
            source: 'MATCH_RESULT' as const,
            ratingScaleVersion: 1,
            reason: `[SEED-AI002] Trận xác thực #${idx + 1}.`,
            createdAt: daysFromNow(-50 + idx * 8),
          })),
        ];
        await tx.ratingHistory.createMany({ data: historyRows });
      }

      const p = (index: number) =>
        playerByEmail.get(`player${index}@etm.demo`)!;

      // Clean up legacy Phase 1 draft category/registration if present from earlier seed run
      await tx.registration.deleteMany({ where: { id: aid(505) } });
      await tx.team.deleteMany({ where: { id: aid(305) } });
      await tx.ruleDocument.deleteMany({ where: { id: aid(253) } });
      await tx.category.deleteMany({ where: { id: aid(103) } });

      // 1. Tournament (REGISTRATION_OPEN)
      await tx.tournament.upsert({
        where: { id: tournamentId },
        create: {
          id: tournamentId,
          organizerId: organizer.id,
          name: 'ETM Student Championship 2026 (AI002 Demo)',
          description:
            'Giải đấu mẫu cho AI002: toàn bộ các đội PENDING đều đã đạt điều kiện cứng và cạnh tranh suất trống để AI đề xuất đội phù hợp nhất cho BTC.',
          status: 'REGISTRATION_OPEN',
          registrationOpensAt: daysFromNow(-15),
          registrationClosesAt: daysFromNow(30),
          startsAt: daysFromNow(35),
          endsAt: daysFromNow(60),
          resultConfirmationHours: 4,
          generalRules:
            '1. Tất cả tuyển thủ phải khai báo trung thực hồ sơ game và bậc rank hiện tại; nghiêm cấm hành vi smurf hoặc mượn tài khoản.\n2. Đội trưởng cung cấp Discord liên hệ hợp lệ để BTC gửi lịch check-in.\n3. Khi số đội đăng ký vượt quá số suất trống, BTC ưu tiên các đội có hồ sơ minh bạch, bằng chứng thi đấu đáng tin cậy và ít rủi ro xung đột lịch.',
        },
        update: {
          status: 'REGISTRATION_OPEN',
          registrationOpensAt: daysFromNow(-15),
          registrationClosesAt: daysFromNow(30),
          startsAt: daysFromNow(35),
          endsAt: daysFromNow(60),
        },
      });

      // 2. Categories
      // Category #910101: maxTeams = 3, 1 team already ACCEPTED -> 2 remaining slots for 4 competing PENDING teams
      await tx.category.upsert({
        where: { id: catLolId },
        create: {
          id: catLolId,
          tournamentId,
          gameId: lolGame.id,
          name: 'LoL Sinh viên - Gold đến Master (AI002 Demo)',
          description:
            'Hạng mục đồng đội có maxTeams = 3 (1 đội đã duyệt, còn 2 suất trống cho 4 đội PENDING cạnh tranh).',
          participationType: 'TEAM',
          rankMinId: lolGoldIv,
          rankMaxId: lolMaster,
          minPlayers: 2,
          maxPlayers: 5,
          maxTeams: 3,
          eligibilityNotes:
            'Ưu tiên các đội cung cấp đầy đủ MSSV, Discord liên hệ của đội trưởng và có lịch sử thi đấu rõ ràng.',
        },
        update: {
          rankMinId: lolGoldIv,
          rankMaxId: lolMaster,
          minPlayers: 2,
          maxPlayers: 5,
          maxTeams: 3,
        },
      });

      await tx.category.upsert({
        where: { id: catFcoId },
        create: {
          id: catFcoId,
          tournamentId,
          gameId: fcoGame.id,
          name: 'FC Online - Solo Open (AI002 Demo)',
          description:
            'Hạng mục cá nhân (SOLO) không giới hạn rank, gồm 2 hồ sơ PENDING hợp lệ để test AI002 cho SOLO.',
          participationType: 'SOLO',
          rankMinId: null,
          rankMaxId: null,
          minPlayers: 1,
          maxPlayers: 1,
          maxTeams: 8,
          eligibilityNotes: null,
        },
        update: {
          minPlayers: 1,
          maxPlayers: 1,
          maxTeams: 8,
        },
      });

      // 3. CategoryEligibilityRules for LoL category
      const eligibilityRules = [
        {
          id: aid(201),
          categoryId: catLolId,
          name: 'Tư cách sinh viên và MSSV',
          description:
            'Tất cả thành viên là sinh viên đại học/cao đẳng và ghi đầy đủ danh sách MSSV khớp với số thành viên trong hồ sơ application.',
          isRequired: true,
          sortOrder: 1,
        },
        {
          id: aid(202),
          categoryId: catLolId,
          name: 'Kênh liên hệ Discord đội trưởng',
          description:
            'Đội trưởng cung cấp tên tài khoản Discord trong hồ sơ application để BTC gửi thông báo check-in.',
          isRequired: true,
          sortOrder: 2,
        },
        {
          id: aid(203),
          categoryId: catLolId,
          name: 'Cam kết lịch thi đấu cuối tuần',
          description:
            'Khuyến nghị đội xác nhận có thể thi đấu vào khung giờ tối Thứ 7 & Chủ nhật và check-in trước 15 phút.',
          isRequired: false,
          sortOrder: 3,
        },
      ];
      for (const rule of eligibilityRules) {
        await tx.categoryEligibilityRule.upsert({
          where: { id: rule.id },
          create: rule,
          update: {
            name: rule.name,
            description: rule.description,
            isRequired: rule.isRequired,
            sortOrder: rule.sortOrder,
          },
        });
      }

      // 4. RuleDocuments & RuleChunks
      const ruleDocs = [
        {
          id: aid(251),
          tournamentId,
          categoryId: null,
          title: 'Điều lệ chung ETM Student Championship 2026',
          fileUrl: 'https://example.invalid/rules/ai002-general-2026.pdf',
          mimeType: 'application/pdf',
          checksum: 'ai002-demo-general-rules-v1',
          isProcessed: true,
        },
        {
          id: aid(252),
          tournamentId,
          categoryId: catLolId,
          title: 'Quy định xét chọn đội hạng mục LoL Sinh viên',
          fileUrl: 'https://example.invalid/rules/ai002-lol-rules-2026.pdf',
          mimeType: 'application/pdf',
          checksum: 'ai002-demo-lol-rules-v1',
          isProcessed: true,
        },
      ];
      for (const doc of ruleDocs) {
        await tx.ruleDocument.upsert({
          where: { id: doc.id },
          create: doc,
          update: {
            title: doc.title,
            isProcessed: doc.isProcessed,
          },
        });
      }

      const ruleChunks = [
        {
          id: aid(261),
          ruleDocumentId: aid(251),
          chunkIndex: 0,
          pageNumber: 1,
          content:
            'Điều 3 - Tiêu chí xét duyệt khi vượt chỉ tiêu: BTC ưu tiên các đội có hồ sơ đầy đủ, bằng chứng thi đấu xác thực trên hệ thống và ít nguy cơ xung đột lịch giữa các hạng mục.',
          metadata: { section: 'selection-priority', language: 'vi' },
        },
        {
          id: aid(262),
          ruleDocumentId: aid(251),
          chunkIndex: 1,
          pageNumber: 2,
          content:
            'Điều 5 - Chống gian lận và khai báo trung thực: Tuyển thủ có độ chênh lệch lớn giữa hồ sơ tự khai và lịch sử thi đấu hệ thống sẽ bị BTC yêu cầu xác minh bổ sung trước khi phê duyệt.',
          metadata: { section: 'fair-play', language: 'vi' },
        },
        {
          id: aid(263),
          ruleDocumentId: aid(252),
          chunkIndex: 0,
          pageNumber: 1,
          content:
            'Mục 2.1 - Điều kiện sinh viên LoL: Các đội phải cung cấp đầy đủ MSSV của tất cả thành viên và xuất trình thẻ sinh viên khi BTC yêu cầu xác minh trực tiếp.',
          metadata: { section: 'lol-student-verification', language: 'vi' },
        },
        {
          id: aid(264),
          ruleDocumentId: aid(252),
          chunkIndex: 1,
          pageNumber: 2,
          content:
            'Mục 2.2 - Kênh liên hệ & Check-in: Đội trưởng bắt buộc cung cấp tài khoản Discord để nhận thông báo lịch đấu và check-in trước trận 15 phút.',
          metadata: { section: 'lol-checkin', language: 'vi' },
        },
      ];
      for (const chunk of ruleChunks) {
        await tx.ruleChunk.upsert({
          where: { id: chunk.id },
          create: chunk,
          update: {
            content: chunk.content,
            pageNumber: chunk.pageNumber,
          },
        });
      }

      // 5. Teams, Members & Registrations (ALL eligible under hard DB checks!)
      const seedTeams: Array<{
        teamId: number;
        regId: number;
        categoryId: number;
        captainId: number;
        name: string;
        tag: string;
        teamStatus: 'ACCEPTED' | 'PENDING';
        regStatus: 'APPROVED' | 'PENDING';
        memberIds: number[];
        application: Record<string, unknown> | null;
        submittedDaysAgo: number;
      }> = [
        // Benchmark team already ACCEPTED in LoL category (1/3 slots taken)
        {
          teamId: aid(300),
          regId: aid(500),
          categoryId: catLolId,
          captainId: p(10),
          name: 'AI002 Approved Baseline',
          tag: 'A2OK',
          teamStatus: 'ACCEPTED',
          regStatus: 'APPROVED',
          memberIds: [p(10), p(11)],
          application: {
            university: 'Đại học Bách Khoa TP.HCM',
            studentIds: ['2210010', '2210011'],
            captainDiscord: 'baseline_cap',
            weekendAvailable: true,
          },
          submittedDaysAgo: 10,
        },
        // Competing Pending #1: Strongest all-round team (clean app, fresh + strong System Rating, balanced) -> Expected Top 1 APPROVE
        {
          teamId: aid(301),
          regId: aid(501),
          categoryId: catLolId,
          captainId: p(1),
          name: 'AI002 Clean Squad',
          tag: 'CLN',
          teamStatus: 'PENDING',
          regStatus: 'PENDING',
          memberIds: [p(1), p(2)],
          application: {
            university: 'Đại học Bách Khoa TP.HCM',
            studentIds: ['2310101', '2310102'],
            captainDiscord: 'capone_hcmut',
            weekendAvailable: true,
            note: 'Cả 2 thành viên là sinh viên năm 3, sẵn sàng check-in trước 15 phút vào tối Thứ 7 & Chủ nhật và xuất trình thẻ sinh viên khi BTC yêu cầu.',
          },
          submittedDaysAgo: 4,
        },
        // Competing Pending #2: Solid eligible team (clean app, moderate evidence) -> Expected Top 2 APPROVE
        {
          teamId: aid(302),
          regId: aid(502),
          categoryId: catLolId,
          captainId: p(4),
          name: 'AI002 Steady Squad',
          tag: 'STD',
          teamStatus: 'PENDING',
          regStatus: 'PENDING',
          memberIds: [p(4), p(8)],
          application: {
            university: 'Đại học Khoa học Tự nhiên',
            studentIds: ['2210404', '2210808'],
            captainDiscord: 'freshgrind_lol',
            weekendAvailable: true,
            note: 'Đội đầy đủ hồ sơ, sẵn sàng thi đấu lịch cuối tuần.',
          },
          submittedDaysAgo: 3,
        },
        // Competing Pending #3: Eligible team, but player9 also plays FC Online Solo in same tournament (schedule risk) + outside top 2 slots -> Expected #3 REVIEW
        {
          teamId: aid(303),
          regId: aid(503),
          categoryId: catLolId,
          captainId: p(9),
          name: 'AI002 Multi-Cat Squad',
          tag: 'MLT',
          teamStatus: 'PENDING',
          regStatus: 'PENDING',
          memberIds: [p(9), p(12)],
          application: {
            university: 'Đại học Sư phạm Kỹ thuật',
            studentIds: ['2310909', '2311212'],
            captainDiscord: 'multicat_cap',
            weekendAvailable: true,
          },
          submittedDaysAgo: 2,
        },
        // Competing Pending #4: Passes hard rank bounds (Diamond I & Master in Gold..Master),
        // but has STALE 160d rating (player3) + huge >20pt gap (player5) + incomplete app & PII to verify redaction -> Expected #4 REVIEW
        {
          teamId: aid(304),
          regId: aid(504),
          categoryId: catLolId,
          captainId: p(3),
          name: 'AI002 Risk Signal Squad',
          tag: 'RSK',
          teamStatus: 'PENDING',
          regStatus: 'PENDING',
          memberIds: [p(3), p(5)],
          application: {
            university: 'Đại học Công nghệ Thông tin',
            studentIds: ['2110303'],
            contactNote:
              'Liên hệ qua email captain.demo@example.com hoặc SĐT 0912345678, hiện chưa có Discord.',
          },
          submittedDaysAgo: 1,
        },
        // SOLO Category #910102: 2 eligible PENDING SOLO registrations (uses player6 so player2 in AI002 Clean Squad stays single-category!)
        {
          teamId: aid(311),
          regId: aid(511),
          categoryId: catFcoId,
          captainId: p(6),
          name: 'AI002 Solo Pro',
          tag: 'SPRO',
          teamStatus: 'PENDING',
          regStatus: 'PENDING',
          memberIds: [p(6)],
          application: {
            captainDiscord: 'apexace_fco',
            note: 'Sẵn sàng thi đấu FC Online Solo.',
          },
          submittedDaysAgo: 2,
        },
        {
          teamId: aid(312),
          regId: aid(512),
          categoryId: catFcoId,
          captainId: p(9),
          name: 'AI002 Solo Challenger',
          tag: 'SCHL',
          teamStatus: 'PENDING',
          regStatus: 'PENDING',
          memberIds: [p(9)],
          application: {
            captainDiscord: 'player9_fco',
            note: 'Đăng ký thi đấu song song FC Online Solo và LoL.',
          },
          submittedDaysAgo: 1,
        },
      ];

      for (const spec of seedTeams) {
        const submittedAt = daysFromNow(-spec.submittedDaysAgo);

        await tx.team.upsert({
          where: { id: spec.teamId },
          create: {
            id: spec.teamId,
            categoryId: spec.categoryId,
            captainId: spec.captainId,
            name: spec.name,
            tag: spec.tag,
            status: spec.teamStatus,
          },
          update: {
            categoryId: spec.categoryId,
            captainId: spec.captainId,
            name: spec.name,
            tag: spec.tag,
            status: spec.teamStatus,
          },
        });

        // Remove stale members if this team ID was re-seeded with a different roster
        await tx.teamMember.deleteMany({
          where: {
            teamId: spec.teamId,
            userId: { notIn: spec.memberIds },
          },
        });

        for (const memberUserId of spec.memberIds) {
          const role =
            memberUserId === spec.captainId ? 'CAPTAIN' : 'MEMBER';
          await tx.teamMember.upsert({
            where: {
              teamId_userId: {
                teamId: spec.teamId,
                userId: memberUserId,
              },
            },
            create: {
              teamId: spec.teamId,
              userId: memberUserId,
              role,
              joinedAt: submittedAt,
              leftAt: null,
            },
            update: {
              role,
              leftAt: null,
            },
          });
        }

        await tx.registration.upsert({
          where: { id: spec.regId },
          create: {
            id: spec.regId,
            teamId: spec.teamId,
            submittedById: spec.captainId,
            reviewedById: spec.regStatus === 'APPROVED' ? organizer.id : null,
            status: spec.regStatus,
            application: spec.application as any,
            submittedAt,
            reviewedAt: spec.regStatus === 'APPROVED' ? submittedAt : null,
            reviewNote:
              spec.regStatus === 'APPROVED'
                ? 'Đã duyệt trước (dữ liệu nền quota 1/3).'
                : null,
            rosterLockedAt: spec.regStatus === 'APPROVED' ? submittedAt : null,
          },
          update: {
            submittedById: spec.captainId,
            status: spec.regStatus,
            application: spec.application as any,
            submittedAt,
          },
        });
      }

      // Advance sequences so subsequent API inserts never collide with 910xxx IDs.
      await tx.$executeRaw`
        DO $$
        DECLARE table_name TEXT;
        BEGIN
          FOREACH table_name IN ARRAY ARRAY[
            'users', 'tournaments', 'categories', 'category_eligibility_rules',
            'rule_documents', 'rule_chunks', 'teams', 'team_members',
            'registrations', 'player_ratings', 'rating_history'
          ] LOOP
            EXECUTE format(
              'SELECT setval(pg_get_serial_sequence(%L, %L), COALESCE((SELECT MAX(id) FROM %I), 1), true)',
              table_name,
              'id',
              table_name
            );
          END LOOP;
        END
        $$;
      `;
    },
    { maxWait: 10_000, timeout: 60_000 },
  );

  console.info(
    '[seed-ai002] Đã nạp dữ liệu mẫu AI002: Tournament #910001, Category LoL #910101 (4 đội PENDING hợp lệ cạnh tranh 2 suất trống), Category FC Online SOLO #910102 (2 hồ sơ PENDING).',
  );
}

async function runStandalone() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL is required to run seed-ai002-registrations.');
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error('The AI002 demo seed must not be run in production.');
  }
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString }),
  });
  try {
    await seedAi002DemoRegistrations(prisma);
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  runStandalone().catch((error) => {
    console.error('AI002 demo seed failed:', error);
    process.exitCode = 1;
  });
}
