# Games

## Phạm vi và code

Module `src/modules/games` quản lý danh mục game mà category có thể chọn.

## API hiện có

Base path `/api/v1/games`:

| Method | Path | Quyền | Ý nghĩa |
|---|---|---|---|
| GET | `/` | Public | Danh sách game active, loại hình chính và rank catalog active đã sắp theo thứ tự. |
| GET | `/:id` | Public | Chi tiết game active cùng rank catalog active. |
| GET | `/manage` | ADMIN | Danh sách gồm inactive và toàn bộ rank (kể cả inactive). |
| GET | `/manage/:id` | ADMIN | Chi tiết gồm inactive và toàn bộ rank. |
| POST | `/` | ADMIN | Tạo game; bắt buộc chọn loại hình chính `TEAM` hoặc `SOLO`. |
| PATCH | `/:id` | ADMIN | Sửa metadata/loại hình chính/active state; không đổi loại hình khi category đang tham chiếu. |

## Dữ liệu và lifecycle

Model `Game`: name unique, slug unique, description, `participationType` (loại hình chính được seed là `TEAM` hoặc `SOLO`), `isActive`, timestamps. `GameRank` lưu catalog rank có thứ tự theo game: code, tên hiển thị, tier/division, `rankScore` ETM chuẩn hóa thang 0–100 và trạng thái active. Unique theo `(gameId, code)`; index theo game/thứ tự và game/điểm. API category yêu cầu loại hình category trùng với loại hình chính của game khi tạo hoặc khi cập nhật một trong hai trường.

`rankScore` là điểm thứ tự chuẩn hóa nội bộ ETM, không phải điểm rank chính thức trong game. Catalog hiện seed các rank chính theo danh mục cố định: League of Legends, Liên Quân Mobile, VALORANT, Free Fire và FC Online. Data rank có thể thay đổi theo mùa/bản cập nhật; seed giữ rank cũ nhưng đánh dấu inactive nếu rank không còn trong catalog mới.

Nguồn đối chiếu rank chính thức: [League of Legends](https://support.riotgames.com/en-us/league-of-legends/gameplay/ranked-tiers-divisions-and-queues), [VALORANT](https://support.riotgames.com/en-us/valorant/gameplay/valorant-competitive-mode-faq), [Liên Quân Mobile](https://lienquan.garena.vn/tag/reset-rank/), [Free Fire](https://ffsupport.garena.com/hc/en-us/articles/10170304640922-Rank-Issues), [FC Online](https://fconline.garena.vn/category/ban-tin-cap-nhat/). Rank catalog cần được rà soát và cập nhật theo mùa/bản cập nhật trước khi dùng làm dữ liệu production.

Để cập nhật catalog trên database đã migrate, chạy `npx prisma migrate deploy`, `npx prisma generate`, rồi `npm run seed:games` trong `backend/`. Script seed riêng chỉ upsert game/rank; nó không tạo demo users, tournaments hay teams. Script từ chối chạy trong môi trường `production`.

Tên và slug được trim/validate; trùng unique được chuyển thành conflict.

## Ranh giới

Game là catalog metadata và nguồn rank choices cho Player Game Profile tương lai. `Category.rankMinId`/`rankMaxId` tham chiếu rank catalog để BTC đặt khoảng rank; service kiểm tra cả hai cùng được chọn, đang active, thuộc game của category và đúng thứ tự. Đổi rank bounds bị chặn khi category đã có team. Hệ thống hiện lưu/validate giới hạn nhưng chưa áp dụng điều kiện này vào đăng ký vì Player Game Profile chưa được nối vào registration flow.
