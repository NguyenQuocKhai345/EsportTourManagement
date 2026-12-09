# Backend docs

Tài liệu này là bản đồ bối cảnh cho các phiên làm việc với Backend Esport Tournament Management System.

## Đọc theo thứ tự

1. [Bối cảnh toàn hệ thống](./esport_tournament_system_context.md): nghiệp vụ tổng quan, thuật ngữ, các domain đã thảo luận và định hướng sản phẩm.
2. [Kiến trúc và database](./modules/architecture-database.md): cấu trúc backend thực tế, các bảng/nhóm bảng và ranh giới giữa phần đã triển khai với phần roadmap.
3. Tài liệu module tương ứng với chức năng đang sửa:
   - [Authentication](./modules/authentication.md)
   - [User profile](./modules/user-profile.md)
   - [Player Game Profiles](./modules/player-game-profiles.md)
   - [Admin users](./modules/admin-users.md)
   - [Games](./modules/games.md)
   - [Tournaments](./modules/tournaments.md)
   - [Categories](./modules/categories.md)
   - [Teams](./modules/teams.md)
   - [Rules](./modules/rules.md)
   - [Registrations](./modules/registrations.md)

`../agent.md` quy định quy trình bắt buộc: đọc tài liệu chung và module liên quan trước khi sửa; cập nhật tài liệu module khi có behavior, lifecycle, schema hoặc API mới; cập nhật tài liệu chung nếu thay đổi ảnh hưởng xuyên module hoặc thay đổi nguyên tắc nghiệp vụ toàn hệ thống.

Tài liệu mô tả hiện trạng phải được đối chiếu với source code và `backend/prisma/schema.prisma`. Nếu có khác biệt, source code/migration hiện hành là bằng chứng về implementation; không biến nội dung roadmap thành behavior đã có.

## AI Service

- [Nền tảng AI Service](./ai-service/base.md): tiến trình độc lập, contract AI00x, luồng request, cấu hình local, diagnostics và lựa chọn provider.
- [AI001 — Xếp hạng ứng viên xin gia nhập đội](./ai-service/ai001.md): API Captain, quy tắc đánh giá 2 nguồn rating độc lập, lọc PII, Hybrid LLM, lịch sử/cooldown/`isStale` và kiểm thử.
- [AI002 — Đánh giá & đề xuất hồ sơ đăng ký cho BTC](./ai-service/ai002.md): API cấp hạng mục cho BTC/Admin, xếp hạng điểm phù hợp, Hybrid LLM đọc điều kiện + `RuleDocument`/`RuleChunk` + `application`, anti-hallucination guard và seed mẫu.
