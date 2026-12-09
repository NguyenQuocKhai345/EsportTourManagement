# Nền tảng AI Service

## Mục tiêu và phạm vi hiện tại

AI Service là một tiến trình NestJS riêng, chạy mặc định ở cổng `8000`. Backend chính tiếp tục chạy mặc định ở cổng `3000` và là cổng duy nhất mà frontend gọi. AI Service chỉ nhận lời gọi nội bộ từ Backend qua secret dùng chung.

Phần hiện tại gồm nền tảng vận hành `AI00x`, **AI001 đầy đủ 3 giai đoạn** và **AI002 đầy đủ 3 giai đoạn** (cả hai đều hỗ trợ `rule-based-baseline` khi `AI_PROVIDER=none`, **Hybrid LLM** qua `groq`, `openrouter`, `openai-compatible`, `gemini`, **backup provider dự phòng** khi provider chính gặp lỗi như Gemini 503, cùng API lịch sử/cooldown/`isStale` ở Backend), chưa có RAG. Danh sách capabilities hiện có `AI001` và `AI002` (đều contract version `1.0`). API key của provider chính và dự phòng chỉ nằm ở `backend/.env.ai` phía AI Service; Backend chính không đọc API key. Xem chi tiết tại [ai001.md](./ai001.md) và [ai002.md](./ai002.md).

## Sơ đồ luồng

```mermaid
flowchart LR
  FE[Frontend] -->|HTTP API :3000| BE[Backend NestJS]
  BE -->|HTTP nội bộ + x-ai-service-token| AIS[AI Service NestJS :8000]
  AIS --> REG[Task Registry: AI00x handlers]
  REG -. tương lai .-> TASK[Task handler / AI001...]
  TASK -. tương lai .-> PROVIDER[Provider adapter: model API]
  BE -->|sau này: lưu kết quả nghiệp vụ| DB[(PostgreSQL / Prisma)]
  AIS -. hiện tại không truy cập .-> DB
```

Frontend không gọi trực tiếp cổng 8000. Backend xác thực người dùng, kiểm tra quyền, chuẩn bị input theo task contract, gọi AI Service, kiểm tra kết quả và quyết định lưu kết quả vào model nghiệp vụ phù hợp. AI Service xử lý tác vụ và trả kết quả; nó không sở hữu database nghiệp vụ.

## Các thành phần đã tạo

| Thành phần | File | Trách nhiệm |
| --- | --- | --- |
| Contract dùng chung | `src/ai-contracts/ai-service.contract.ts` | Cấu trúc request, task handler, capability, health và execution metadata. |
| Contract AI001 | `src/ai-contracts/ai001-candidate-ranking.contract.ts` | Input/output contract v1.0 và runtime validator cho tác vụ AI001. |
| Contract AI002 | `src/ai-contracts/ai002-registration-review.contract.ts` | Input/output contract v1.0 và runtime validator cho tác vụ AI002 (gồm `RuleDocument`/`RuleChunk`). |
| DTO chẩn đoán | `src/ai-contracts/ai-diagnostics.dto.ts` | Validate payload echo. |
| Tiến trình độc lập | `src/ai-service/main.ts` | Khởi tạo Nest app riêng, prefix `/internal/ai/v1`, cổng `AI_PORT`. |
| Module AI | `src/ai-service/ai-service.module.ts` | Đăng ký controller, registry, task AI001, AI002, token guard và provider port. |
| Registry | `src/ai-service/core/ai-task-registry.ts` | Tra cứu task theo mã; phát hiện mã trùng; hiện đã đăng ký `AI001`, `AI002`. |
| Shared Rating Evaluator | `src/ai-service/shared/rating-evidence.evaluator.ts` | Đánh giá độc lập độ mới Game Rating và bằng chứng System Rating bằng code (dùng chung cho AI001 & AI002). |
| AI001 Handler (GĐ1 & GĐ2) | `src/ai-service/tasks/ai001/ai001-candidate-ranking.handler.ts` | Đánh giá ứng viên xin gia nhập đội (tự chọn `RULE_BASED_BASELINE` hoặc `HYBRID_LLM` theo cấu hình `AI_PROVIDER`). |
| AI002 Handler (GĐ1 & GĐ2) | `src/ai-service/tasks/ai002/ai002-registration-review.handler.ts`, `ai002-baseline.evaluator.ts` | Đánh giá, xếp hạng và đề xuất các đội `PENDING` phù hợp nhất cho hạng mục (tự chọn `RULE_BASED_BASELINE` hoặc `HYBRID_LLM` theo cấu hình `AI_PROVIDER`). |
| AI001 Prompt & Output Guard | `src/ai-service/tasks/ai001/ai001-prompt.builder.ts`, `ai001-llm-output.validator.ts` | Xây prompt Hybrid có rubric và kiểm tra chống bịa dữ liệu (ID, thứ hạng, luật cứng eligibility). |
| AI002 Prompt & Output Guard | `src/ai-service/tasks/ai002/ai002-prompt.builder.ts`, `ai002-llm-output.validator.ts` | Xây prompt Hybrid đọc `CategoryEligibilityRule`, `RuleDocument`/`RuleChunk`, `application` (chống prompt injection) và khóa chống bịa dữ liệu (quota suất trống, luật phòng vệ, số liệu rating). |
| Provider port & adapters | `src/ai-service/core/ai-provider.port.ts`, `src/ai-service/providers/*` | Interface `AiProvider`, `OpenAiCompatibleAiProvider` (Groq/OpenRouter), `GeminiAiProvider` và factory đọc `.env.ai`. |
| Internal controller | `src/ai-service/controllers/ai-internal.controller.ts` | Health, capabilities, thực thi task đã đăng ký và diagnostic echo. |
| Internal auth | `src/ai-service/guards/ai-internal-token.guard.ts` | So sánh `x-ai-service-token` với `AI_INTERNAL_TOKEN`. |
| Backend client | `src/ai-client/ai-service.client.ts` | Gọi service nội bộ (`health`, `diagnosticEcho`, `executeTask`), timeout và chuẩn hóa lỗi. |
| API Captain AI001 | `src/modules/teams/team-candidate-ranking.service.ts` | Kiểm tra quyền Captain, lọc PII, gọi AI001, validate và lưu DB. |
| API BTC AI002 | `src/modules/registrations/registration-ai-review.service.ts` | Kiểm tra quyền BTC/Admin theo hạng mục (`POST /categories/:categoryId/registration-ai-reviews`), lọc PII đệ quy `application`, gửi benchmark + `RuleDocument`/`RuleChunk`, gọi AI002, validate và lưu DB (không tự duyệt). |
| API chẩn đoán admin | `src/ai-client/admin-ai-diagnostics.controller.ts` | Endpoint có đăng nhập và role ADMIN để kiểm tra kết nối. |

## API và luồng thực thi hiện có

### Từ Backend chính

- `GET /api/v1/admin/ai/diagnostics/health`: ADMIN gọi Backend; Backend gọi `GET /internal/ai/v1/health`; trả trạng thái service, mode, số task và trạng thái diagnostics.
- `POST /api/v1/admin/ai/diagnostics/echo` với `{ "message": "hello" }`: ADMIN gọi Backend; Backend gửi payload và internal token sang AI Service; service xác thực token rồi trả lại đúng nội dung cùng các bước đã đi qua. Đây là echo kiểm tra kết nối, **không gọi AI/provider**.

Response ngoài của Backend được `TransformInterceptor` bọc theo envelope hiện có. Kết quả echo có `execution.steps` để thấy: Backend gửi request → AI Service xác thực token → echo handler tạo response → Backend nhận response.

### Chỉ dành cho lời gọi nội bộ

Các route dưới `/internal/ai/v1` yêu cầu header `x-ai-service-token`:

- `GET /health`
- `GET /capabilities`
- `POST /tasks`
- `POST /diagnostics/echo` (chỉ bật ngoài production khi `AI_DIAGNOSTICS_ENABLED=true`)

`POST /tasks` chỉ chạy task đã được đăng ký. Hiện `AI001` (v1.0) và `AI002` (v1.0) đã được đăng ký; các mã chưa đăng ký như `AI003` vẫn trả 404. Không có fallback tự bịa kết quả.

## Chạy local

Hai tiến trình dùng file cấu hình riêng: Backend API đọc `backend/.env`; AI Service độc lập đọc `backend/.env.ai`. Tạo một secret ngẫu nhiên dài ít nhất 32 ký tự và đặt **cùng giá trị** cho `AI_INTERNAL_TOKEN` trong cả hai file. `.env.ai` đã được gitignore; file mẫu `.env.ai.example` chỉ chứa placeholder. Không gửi secret hoặc provider key vào frontend, git, tài liệu chia sẻ hay chat.

```env
# backend/.env — Backend API
AI_SERVICE_URL=http://127.0.0.1:8000/internal/ai/v1
AI_INTERNAL_TOKEN=<cung-secret-ben-duoi>
AI_SERVICE_TIMEOUT_MS=10000
AI_DIAGNOSTICS_ENABLED=true

# backend/.env.ai — AI Service riêng
AI_PORT=8000
AI_HOST=127.0.0.1
AI_INTERNAL_TOKEN=<cung-secret-ben-tren>
AI_DIAGNOSTICS_ENABLED=true
```

Mở hai terminal tại thư mục `backend`:

```bash
npm run start:dev
```

```bash
npm run start:ai:dev
```

Đăng nhập tài khoản ADMIN trên frontend hoặc lấy access token theo luồng đăng nhập hiện tại, sau đó gọi `GET /api/v1/admin/ai/diagnostics/health` hoặc `POST /api/v1/admin/ai/diagnostics/echo`. Không cần API key model cho bước này. Trong production, đặt `AI_DIAGNOSTICS_ENABLED=false`; diagnostics luôn bị tắt khi `NODE_ENV=production`. Chỉ bind `AI_HOST` ra mạng cần thiết và không public port 8000 ra Internet.

## Cấu hình và lỗi

| Biến | File đọc | Ý nghĩa / lấy giá trị ở đâu | Mặc định hoặc ví dụ |
| --- | --- | --- | --- |
| `AI_PORT` | `.env.ai` | Port AI Service lắng nghe; chọn port chưa bị tiến trình khác dùng. | `8000` |
| `AI_HOST` | `.env.ai` | Địa chỉ network interface để bind. Dùng loopback khi chạy local; môi trường container/private network có thể cần `0.0.0.0`. | `127.0.0.1` local |
| `AI_SERVICE_URL` | `.env` | URL gốc mà Backend gọi; ghép với route `/health` hoặc `/diagnostics/echo`. Đặt theo địa chỉ mà Backend nhìn thấy được. | `http://127.0.0.1:8000/internal/ai/v1` |
| `AI_INTERNAL_TOKEN` | Cả hai file | Secret tự tạo để Backend chứng minh lời gọi nội bộ; không lấy từ provider. Tạo chuỗi ngẫu nhiên tối thiểu 32 ký tự rồi sao chép giống nhau vào hai file. | Bắt buộc |
| `AI_SERVICE_TIMEOUT_MS` | `.env` | Thời gian Backend chờ AI Service trả lời (ms). Nên lớn hơn `AI_PROVIDER_TIMEOUT_MS` khi bật LLM. | `25000` |
| `AI_DIAGNOSTICS_ENABLED` | Cả hai file | Bật echo diagnostic. Phải là `true` ở cả hai phía; không bật khi production. | `true` local, `false` production |
| `AI_PROVIDER` | `.env.ai` | Chọn provider LLM: `none`, `groq`, `openrouter`, `openai-compatible`, hoặc `gemini`. Đặt `none` để chạy baseline không cần API key. | `none` |
| `AI_API_KEY` | `.env.ai` | API key tạo từ dashboard của provider đã chọn. Chỉ đặt ở `.env.ai` local, không đưa vào git/chat. | Bắt buộc khi `AI_PROVIDER != none` |
| `AI_MODEL` | `.env.ai` | Mã model theo tài liệu provider (VD: `openai/gpt-oss-120b`, `meta-llama/llama-3.3-70b-instruct:free`, `gemini-3.5-flash-lite`). | Bắt buộc khi `AI_PROVIDER != none` |
| `AI_PROVIDER_BASE_URL` | `.env.ai` | Ghi đè endpoint API (mặc định có sẵn cho `groq`, `openrouter`, `gemini`; bắt buộc với `openai-compatible`). | Mặc định theo provider |
| `AI_PROVIDER_TIMEOUT_MS` | `.env.ai` | Thời gian AI Service chờ phản hồi từ LLM provider (ms). | `20000` |
| `AI_PROVIDER_TEMPERATURE` | `.env.ai` | Độ sáng tạo khi sinh JSON đánh giá (giữ thấp để ổn định). | `0.2` |
| `AI_PROVIDER_MAX_TOKENS` | `.env.ai` | Giới hạn số token đầu ra tối đa cho mỗi lần gọi provider. | `4096` |
| `AI_PROVIDER_JSON_MODE` | `.env.ai` | Gửi `response_format: json_object` với OpenAI-compatible API; đặt `false` nếu model tùy chỉnh không hỗ trợ. | `true` |
| `AI_FALLBACK_PROVIDER` | `.env.ai` | Provider dự phòng khi provider chính lỗi (VD: chính `gemini`, dự phòng `groq`). Đặt `none` nếu không dùng. | `none` |
| `AI_FALLBACK_API_KEY` | `.env.ai` | API key của provider dự phòng (chỉ đặt ở `.env.ai` local). | Bắt buộc khi `AI_FALLBACK_PROVIDER != none` |
| `AI_FALLBACK_MODEL` | `.env.ai` | Model ID của provider dự phòng (VD: `openai/gpt-oss-120b`). | Bắt buộc khi `AI_FALLBACK_PROVIDER != none` |
| `AI001_COOLDOWN_SECONDS` | `.env` | Thời gian chờ tối thiểu (giây) giữa 2 lần chạy AI001 của cùng 1 đội; trả `429` nếu gọi sớm hơn (`0` để tắt). | `30` |
| `AI001_MAX_CANDIDATES` | `.env` | Số lượng ứng viên `PENDING` tối đa trong 1 lần chạy AI001 để bảo vệ token free tier. | `25` |
| `AI002_COOLDOWN_SECONDS` | `.env` | Thời gian chờ tối thiểu (giây) giữa 2 lần chạy AI002 của cùng 1 hạng mục; trả `429` nếu gọi sớm hơn (`0` để tắt). | `30` |
| `AI002_MAX_REGISTRATIONS` | `.env` | Số lượng hồ sơ `PENDING` tối đa trong 1 lần chạy AI002 để bảo vệ token free tier (`0` để không giới hạn). | `20` |

Khi bật cả `AI_PROVIDER` và `AI_FALLBACK_PROVIDER`, `FallbackAiProvider` tự động chuyển sang provider dự phòng nếu provider chính gặp lỗi (như Gemini `503 high demand` hoặc `429`) và gắn cờ `execution.fallbackUsed: true`, `execution.primaryProvider` vào response. Nếu cả hai đều lỗi (hoặc không có dự phòng), AI Service vẫn trả lỗi rõ ràng (`502`/`503`/`504`) và không tự bịa kết quả.

## Hướng mở rộng thành AI00x

Khi bắt đầu một task, định nghĩa input/output có version rõ ràng; thêm handler vào registry; cập nhật capabilities; và thêm API domain ở Backend để kiểm tra quyền/ownership, lấy dữ liệu nghiệp vụ cần thiết, gọi client với request ID, validate kết quả và lưu kết quả nếu nghiệp vụ cần. Chỉ task handler gọi qua `AiProvider`; provider adapter chứa cấu hình model, timeout, retry/limit và chuẩn hóa lỗi. Không để task handler tự truy cập Prisma.

Ví dụ luồng tương lai cho AI001 đánh giá ứng viên: Captain → Backend xác thực quyền xem team và lấy roster/profile/rating → Backend gửi task contract AI001 → AI Service registry chọn AI001 handler → handler dựng input có cấu trúc và gọi provider → handler kiểm tra output schema → trả đánh giá có giải thích/confidence → Backend kiểm tra lại quan hệ team/tournament và lưu run/items vào bảng AI candidate ranking hiện có → Backend trả response cho Captain. AI Service chỉ giữ xử lý inference; Backend giữ quyền truy cập và persistence. Chi tiết này là kiến trúc tương lai, chưa được hiện thực.

## API provider: lựa chọn và thông tin cần cung cấp

Hiện chưa chọn hoặc tích hợp provider. Một adapter ban đầu là đủ; thiết kế port cho phép thay provider hoặc cấu hình fallback sau này. Một số lựa chọn có mức bắt đầu thấp/free tier, nhưng quota và model có thể đổi:

- **Groq**: có tài liệu tương thích OpenAI API; model và giới hạn phụ thuộc tài khoản/model. [OpenAI compatibility](https://console.groq.com/docs/openai), [rate limits](https://console.groq.com/docs/rate-limits).
- **OpenRouter**: có model biến thể `:free`, endpoint tương thích OpenAI; trang hiện mô tả giới hạn free theo request/phút và request/ngày, có thể đổi theo model/tài khoản. [Free models](https://openrouter.ai/collections/free-models).
- **Google Gemini API**: có free tier nhưng giới hạn model/quota; điều khoản free tier cho phép nội dung được dùng để cải thiện sản phẩm, nên không gửi dữ liệu nhận diện cá nhân hoặc dữ liệu nhạy cảm khi chưa có quyết định privacy/consent. [Pricing and free-tier terms](https://ai.google.dev/gemini-api/docs/pricing).

Trước khi thêm provider adapter, cần bạn quyết định/cung cấp:

1. Provider ưu tiên (Groq, OpenRouter, Gemini hoặc provider khác) và có cho phép dự phòng provider thứ hai không.
2. Model ID cụ thể và chấp nhận giới hạn tốc độ/chất lượng ở free tier.
3. API key tạo trong dashboard provider. Không dán key vào hội thoại; chỉ đặt trong secret manager hoặc `backend/.env` local, và chỉ cung cấp tên biến môi trường cần dùng.
4. Chính sách chi phí: chỉ free tier, hay cho phép fallback trả phí khi hết quota (mặc định kiến trúc nên fail rõ ràng, không tự phát sinh phí).
5. Dữ liệu được phép gửi provider: profile/rating có định danh, hay phải loại tên, email, game account ID và các trường nhận diện trước khi gửi.

Không cần cung cấp API key để chạy base hiện tại. Bước nền chỉ cần tự tạo `AI_INTERNAL_TOKEN` local. Trong môi trường này, hai file local `.env` và `.env.ai` được cập nhật với cùng một token ngẫu nhiên; token không được đưa vào git hoặc ghi ra tài liệu.
