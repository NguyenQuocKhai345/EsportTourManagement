# Teams

## Phạm vi và code

Module `src/modules/teams` quản lý Team trong đúng một Category, thông tin chung, roster, Captain, join requests và membership history. Team detail/list chỉ expose user id/name cho roster; không trả email/phone/password. Category trong response kèm game type và rank bounds đã cấu hình.

## API hiện có

| Method | Path | Quyền | Ý nghĩa |
|---|---|---|---|
| POST | `/api/v1/categories/:categoryId/teams` | PLAYER active | Tạo DRAFT team; Captain là actor token, captain tự có trong roster; nhận memberPhones đồng đội. |
| GET | `/api/v1/categories/:categoryId/teams` | Public (có optional Bearer token) | Danh sách phân trang, lọc visibility theo vai trò/trạng thái giải và đội. |
| GET | `/api/v1/teams/:id` | Public (có optional Bearer token) | Chi tiết Category, Captain và active members theo quy tắc visibility. |
| PATCH | `/api/v1/teams/:id` | Captain, DRAFT | Chỉ field chung name/tag/logoUrl. |
| POST | `/api/v1/teams/:id/members` | Captain, DRAFT, TEAM | Direct add member bằng phone; ghi history `ADDED`. |
| DELETE | `/api/v1/teams/:id/members/:phone` | Captain, DRAFT, TEAM | Soft-remove TeamMember và ghi history removal. |
| PATCH | `/api/v1/teams/:id/captain` | Captain, DRAFT | Đổi sang member đang có trong roster; SOLO không chuyển captain. |
| POST | `/api/v1/teams/:id/join-requests` | PLAYER active (có Player Game Profile) | User hiện tại gửi request; bắt buộc đã có hồ sơ game đang hoạt động cho tựa game của hạng mục; optional message. |
| GET | `/api/v1/teams/:id/join-requests` | Captain | Phân trang/lọc status; user relation chỉ id/name. |
| POST | `/api/v1/teams/:id/join-requests/:requestId/accept` | Captain | Accept request và thêm member atomically. |
| POST | `/api/v1/teams/:id/join-requests/:requestId/reject` | Captain | Reject pending request, không đổi roster. |
| POST | `/api/v1/teams/:id/candidate-rankings` | Captain, DRAFT, TEAM | Gọi AI001 xếp hạng các `PENDING` join request, áp dụng cooldown (`429`) + giới hạn ứng viên, lưu `AICandidateRankingRun`/`Item`; AI không tự accept. |
| GET | `/api/v1/teams/:id/candidate-rankings` | Captain | Liệt kê lịch sử các lần chạy AI001 của đội (phân trang), kèm cờ `isStale` và `staleReasons`. |
| GET | `/api/v1/teams/:id/candidate-rankings/:runId` | Captain | Xem chi tiết 1 lần chạy AI001 của đội kèm trạng thái hiện tại của từng join request và cờ `isStale`. |

## Bảng và ý nghĩa

- `Team`: một category, captainId, name/tag/logoUrl, status.
- `TeamMember`: quan hệ Team/User hiện tại; một row per Team/User (`@@unique`), `leftAt = NULL` nghĩa là active. Remove ghi `leftAt`; re-add khôi phục row này và cập nhật `joinedAt`.
- `TeamJoinRequest`: request và membership history chung. Status `PENDING`, `ACCEPTED`, `REJECTED`, `ADDED` biểu diễn request/source; `removedAt`, `removedById`, `removalReason` biểu diễn kết thúc membership. Rejoin tạo history record mới; không reset metadata record cũ. `WITHDRAWN` có trong enum nhưng withdraw API chưa triển khai.

- `AICandidateRankingRun` & `AICandidateRankingItem`: lưu metadata mỗi lần Captain chủ động chạy AI001 (`requestId`, `contractVersion`, `provider`, `modelName`, `input`) và kết quả từng ứng viên (`rank`, `score`, `confidence`, `preferredRatingSource`, `reason`, `analysis`). Chi tiết xem [ai001.md](../ai-service/ai001.md).

Roster hiện hành luôn xác định từ `TeamMember` lọc `leftAt: null`, không cần lọc lịch sử `ADDED/ACCEPTED`. History phục vụ nguồn gốc và audit join/remove.

## Lifecycle và invariant

- Quy tắc hiển thị (`GET /categories/:categoryId/teams` và `GET /teams/:id`):
  - BTC của giải (`tournament.organizerId`) và `ADMIN`: thấy toàn bộ đội ở mọi trạng thái.
  - Captain và thành viên đang hoạt động (`leftAt = null`): luôn thấy đội của mình ở mọi trạng thái.
  - Người chơi khác / khách xem công khai: luôn thấy đội `ACCEPTED`; riêng category `TEAM` khi giải đang `REGISTRATION_OPEN` sẽ thấy thêm các đội `DRAFT` để xem và gửi yêu cầu gia nhập.
- Team mới `DRAFT`; chỉ Captain chỉnh sửa thông tin chung/roster khi DRAFT.
- Team chỉ thuộc category tạo ra nó. Team `SOLO` có một member là Captain; không add/remove/join request.
- `TEAM` không vượt `maxPlayers`; remove giữ minPlayers theo rule hiện tại. Team có thể được tạo ban đầu chỉ với Captain; minPlayers phải đạt trước registration theo nghiệp vụ.
- Player chỉ ở tối đa một Team đang hoạt động trong cùng category. DRAFT/PENDING/ACCEPTED được xem là active team lifecycle cho kiểm tra roster; REJECTED/DISBANDED không chiếm slot.
- Kiểm tra điều kiện game & rank sớm ngay khi tạo đội (`POST /categories/:categoryId/teams`), thêm thành viên (`POST /teams/:id/members`), gửi join request (`POST /teams/:id/join-requests`) và duyệt join request (`POST /teams/:id/join-requests/:requestId/accept`): mọi người chơi tham gia đội bắt buộc phải có `PlayerRating` đang hoạt động (`isActive = true`, `gameRating != null`) cho đúng tựa game của hạng mục; nếu hạng mục cấu hình `rankMin`/`rankMax` thì bậc rank hiện tại bắt buộc phải nằm trong khoảng `[rankMin, rankMax]`.
- Join request chỉ cho TEAM/DRAFT và tournament `REGISTRATION_OPEN`; identity từ token; một pending request per Team/User. Chỉ Captain của Team xử lý.
- Accept/reject là PENDING → ACCEPTED/REJECTED; không xử lý lần hai. Accept kiểm tra lại user, membership và capacity rồi cập nhật request + TeamMember trong transaction.
- Category row lock được dùng trong roster/request writes để serialize capacity và membership checks. DB có partial unique indexes cho pending request và active membership history.

## Ranh giới

Không có invitation, self-join approval, tournament registration hay team transfer trong module hiện tại. Registration endpoint/lifecycle gắn Team PENDING/ACCEPTED/REJECTED chưa implement trong current `src/modules`; đối chiếu docs chung trước khi phát triển.
