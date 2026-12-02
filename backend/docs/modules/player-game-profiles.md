# Hồ sơ người chơi theo game và hệ thống rating

## Phạm vi và API

Module `src/modules/player-game-profiles` quản lý hồ sơ do người chơi cung cấp cho từng game. Module dùng bản ghi `PlayerRating` hiện có, với quy tắc mỗi người chơi có tối đa một hồ sơ cho mỗi game. Giá trị rating cũ được giữ trong cột database `rating` để tương thích dữ liệu lịch sử.

### API dành cho người chơi

Các API dưới đây yêu cầu đăng nhập bằng tài khoản có role `PLAYER`. Người chơi chỉ thao tác trên hồ sơ của chính mình; ID người chơi được lấy từ JWT.

| Phương thức | Đường dẫn | Chức năng |
|---|---|---|
| `GET` | `/api/v1/users/me/game-profiles` | Liệt kê hồ sơ đang hoạt động của người chơi. |
| `POST` | `/api/v1/users/me/game-profiles` | Tạo hồ sơ cho một game. |
| `GET` | `/api/v1/users/me/game-profiles/:gameId` | Xem hồ sơ của mình theo game. |
| `PATCH` | `/api/v1/users/me/game-profiles/:gameId` | Cập nhật dữ liệu người chơi cung cấp và tính lại Game Rating. |
| `DELETE` | `/api/v1/users/me/game-profiles/:gameId` | Lưu trữ hồ sơ, giữ nguyên lịch sử rating. |
| `GET` | `/api/v1/users/me/game-profiles/:gameId/rating-history` | Xem lịch sử System Rating theo thang điểm mới. |

### API xem hồ sơ công khai

| Phương thức | Đường dẫn | Chức năng |
|---|---|---|
| `GET` | `/api/v1/players/:playerId/game-profiles` | Liệt kê hồ sơ công khai của người chơi. |
| `GET` | `/api/v1/players/:playerId/game-profiles/:gameId` | Xem hồ sơ công khai theo game. |

Chỉ tài khoản người chơi đang hoạt động mới được hiển thị. API công khai không trả email, số điện thoại, mật khẩu hoặc rating cũ. API cũng không công khai ID tài khoản game.

## Dữ liệu và cách tính rating

`PlayerRating` lưu rank hiện tại, điểm rank/mùa rank nếu có, tên và ID tài khoản game, số năm chơi, số trận, win rate, Game Rating, System Rating và thời điểm cập nhật. `GameRatingConfig` lưu giới hạn số trận và cấu hình công thức theo game.

### Giới hạn kinh nghiệm theo tuổi game

`Game.releaseDate` lưu ngày phát hành của game. Với 5 game cố định, ngày này được điền trong migration và seed:

| Game | Ngày phát hành được dùng |
|---|---|
| League of Legends | `2009-10-27` |
| Liên Quân Mobile | `2016-11-21` |
| VALORANT | `2020-06-02` |
| Free Fire | `2017-12-04` |
| FC Online (FIFA Online 4 Việt Nam) | `2018-06-14` |

FC Online được tính liên tục từ FIFA Online 4; ngày `2018-06-14` là ngày FIFA Online 4 mở Open Beta tại Việt Nam.

Tuổi game được tính lại khi xử lý request, dựa trên ngày UTC hiện tại. Người chơi không thể khai báo số năm chơi lớn hơn tuổi game. `ExperienceScore` được tính theo công thức:

```text
ExperienceScore = yearsPlaying / currentGameAgeYears * 100
```

Do đó, số năm chơi bằng tuổi game tương ứng với ExperienceScore 100. Với game tùy chỉnh không có `releaseDate`, backend dùng `GameRatingConfig.experienceCapYears` làm giới hạn dự phòng. Seed lưu tuổi game hiện tại vào trường này để giữ thông tin cấu hình đồng bộ.

### Công thức Game Rating

```text
Game Rating = 0.4 * RankScore
            + 0.15 * ExperienceScore
            + 0.2 * MatchScore
            + 0.25 * WinRateScore
```

Game Rating nằm trong thang 0–100 và được làm tròn đến hai chữ số thập phân. `RankScore` lấy từ rank active của đúng game trong `GameRank`. `MatchScore` chuẩn hóa theo `GameRatingConfig.matchesCap`, mặc định 2.000 trận. ExperienceScore và MatchScore tối đa 100. Thành phần bị thiếu được tính là 0.

### Khởi tạo và lịch sử System Rating

Khi tạo hồ sơ lần đầu, System Rating được khởi tạo bằng Game Rating và hệ thống ghi một bản ghi `RatingHistory` với nguồn `USER_PROVIDED`. Những lần cập nhật hồ sơ sau đó chỉ tính lại Game Rating, không tự thay đổi System Rating.

Lịch sử rating cũ được gắn `ratingScaleVersion = 0` và không xuất hiện trong API lịch sử mới. API lịch sử chỉ trả bản ghi thang điểm version 1, sắp xếp mới nhất trước.

Service hiện có thao tác nội bộ `recordVerifiedSystemRating`: chỉ ghi nhận điểm trong khoảng 0–100, gắn với một trận đã hoàn tất thuộc đúng game và xác minh người chơi thuộc roster của một trong hai đội tại thời điểm trận kết thúc. Thao tác này cập nhật System Rating và ghi `RatingHistory` trong cùng transaction. Hiện chưa có Match Result API gọi thao tác đó, vì vậy việc cập nhật System Rating tự động từ kết quả thi đấu chưa hoạt động.

AI assessment giữa Game Rating và System Rating chưa được triển khai. Backend hiện chưa tự đánh giá độ tin cậy hoặc chọn nguồn rating ưu tiên; dữ liệu cũ cũng không tự làm điểm rating giảm.

## Điều kiện đăng ký giải

Khi đội nộp đăng ký, mỗi thành viên hiện hoạt phải có hồ sơ đang hoạt động cho game của category. Nếu category cấu hình rank min/max, mỗi thành viên phải có rank hiện tại còn hoạt động và nằm trong khoảng đó. Nếu category không đặt khoảng rank, hồ sơ chưa có rank vẫn được chấp nhận.
