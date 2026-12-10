# Thêm câu hỏi: câu hỏi chính và câu hỏi nâng cao

Website chia câu trắc nghiệm thành hai loại (trường `tier`):

| Loại | `tier` | Nguồn | Hiển thị |
|---|---|---|---|
| Câu hỏi chính | `main` | Câu trong **file đề trắc nghiệm** của chương (ví dụ `Công-nghệ-mạng-Lan-bài-1.docx`; đáp án là phần tô đỏ) | Nhóm "Câu hỏi chính" |
| Câu hỏi nâng cao | `extra` | Câu **bổ sung, nâng cao** soạn theo **giáo trình** của chương (PDF bài giảng) | Nhóm "Câu hỏi nâng cao", có nhãn "Nâng cao" |

Khi một chương có câu nâng cao, trang Trắc nghiệm tự hiện lựa chọn **Câu hỏi chính / Câu hỏi nâng cao / Cả hai nhóm** (kèm số câu); trang đáp án tách hai nhóm; trang môn và chương ghi "30 chính · 10 nâng cao".

## Cách thêm

1. Mỗi chương một tệp `content/added/<mã-chương>.json` (ví dụ `lan-2.json`). Mã chương có trong `content/course.json` (`history-1`…`history-3`, `lan-1`…`lan-9`, `distributed-1`…`distributed-9`) hoặc đã khai báo trong `index.json` (`history-4`, `history-5`, `requirements-1`…`requirements-3`).
2. Chương chưa có ở hai nơi trên (ví dụ Bài 6 Lịch sử Đảng) phải khai báo trong `index.json` → `chapters`; môn mới khai báo trong `index.json` → `subjects` (như môn `requirements`):
   ```json
   {"subjects": [{"id": "requirements", "title": "Phân tích và quản lý yêu cầu", "description": "…"}],
    "chapters": [{"id": "history-6", "subject": "history", "title": "Bài 6. …"}]}
   ```
   Nếu chương đó đã được tạo trên website với cùng mã, tên trên website được giữ nguyên. Nếu trùng tên với một chương khác mã, chương không được tạo và câu của nó bị bỏ qua (không làm hỏng website).
3. Mỗi tệp là một mảng câu:
   ```json
   [
     {
       "tier": "main",
       "prompt": "Loại băng thông nào được đề cập đến trong Ethernet 10BASE-T?",
       "options": ["1 Mbps", "10 Mbps", "100 Mbps", "1 Gbps"],
       "correct": 1,
       "explanation": "Lý do đáp án đúng, vì sao các phương án khác sai.\n\nNguồn đối chiếu: chapter01(1).pdf, trang PDF 4, mục 1.1.1.",
       "sources": ["e4ed5483-2a2a-524d-a3cc-84fd3fda42b1"],
       "from": "Công-nghệ-mạng-Lan-bài-1.docx, câu 1"
     }
   ]
   ```
   - `correct`: vị trí phương án đúng, đếm từ 0; câu nhiều đáp án dùng mảng, ví dụ `[0, 2]`.
   - `options`: 2–6 phương án, không trùng nhau.
   - `explanation`: phần giải thích, dòng cuối bắt buộc dạng `Nguồn đối chiếu: <tài liệu>, trang …`. Nếu đáp án trong file đề có điểm chưa khớp giáo trình, giữ đáp án đó và thêm một câu "Lưu ý: …" (website tô màu cam).
   - `sources`: mã tài liệu của **cùng chương** (xem `content/course.json` → `documents`); để `[]` nếu chưa có.
   - `from`: ghi chú nơi lấy câu (không hiển thị).
   - Câu nhóm (xem `requirements-1.json`): thay `options`/`correct` bằng `"format": "trueFalseGroup"` (mỗi ý chọn Đúng hoặc Sai, `options` là `["Đúng", "Sai"]`) hoặc `"format": "matching"` (ghép nối), và `"parts"`: ít nhất 2 ý, mỗi ý `{"text", "options", "correct", "explanation"}` với `correct` là vị trí đáp án của ý đó.
4. Chạy `npm run check` và `npm test` (`npm test` tự dựng lại `dist/` trước khi kiểm tra). `tests/added.mjs` báo lỗi nếu: sai chương, sai `tier`, phương án trùng, `correct` sai vị trí, thiếu lời giải hoặc dòng nguồn, hoặc **đề trùng với câu đã có trong chương** (website sẽ bỏ qua câu trùng).
5. Triển khai. Lần chạy đầu sau triển khai, website tự nhập các câu mới **một lần** (mã phiên bản tính từ nội dung các tệp). Câu đã có cùng đề trong chương không bị ghi đè; muốn sửa câu đã nhập thì sửa trong trang Quản trị.
6. Nếu có **tệp nguồn mới** (xem mục dưới): sau khi triển khai, chủ trang mở **Quản trị → Tài liệu → Tệp nguồn chờ tải lên** và chọn các tệp gốc. Tệp chưa tải lên thì chưa hiện trong thư viện; câu hỏi vẫn dùng được.

## Tệp nguồn (tệp đề DOCX/PDF của chương)

- Đặt tệp vào `content/source-documents/` và khai báo trong `index.json` → `documents`: `{"id": "lms-lan-4-20261202", "chapter": "lan-4", "filename": "<tên tệp>", "title": "…", "sha256": "<SHA-256 của tệp>"}`. Chỉ nhận `.docx` và `.pdf`.
- `npm run build` kiểm tra tệp có đúng SHA-256, rồi chỉ đưa **dung lượng, SHA-256 và loại tệp** vào worker, **không** nhúng nội dung tệp. Nhờ vậy worker nhẹ (khoảng 2,5 MB thay vì hơn 5 MB) và không chạm giới hạn dung lượng khi thêm tài liệu.
- Sau khi triển khai, website liệt kê các tệp đã khai báo mà chưa có tại **Quản trị → Tài liệu → Tệp nguồn chờ tải lên**. Chủ trang chọn tệp gốc (chọn nhiều tệp cùng lúc được, tên tệp không cần giống). Website chỉ lưu tệp có đúng dung lượng và SHA-256. Dịch vụ có `CONTENT_IMPORT_TOKEN` cũng có thể gửi tệp qua `PUT /api/content-import?id=<id>`.
- Không đổi `sha256` của một `id` đã tải lên; tài liệu mới thì dùng `id` mới.
- Chạy thử trên máy: `npm run dev` tự đăng ký các tệp này. Chạy `npm run dev -- --pending-sources --admin` để thử màn tải lên (tham số của bản local đặt sau `--`).

## Lưu ý

- Không sửa câu trong `content/course.json` để thêm câu mới; thêm vào thư mục này.
- Trang Quản trị → "Nhập câu hỏi" (JSON) cũng nhận `tier` `main`/`extra` nếu cần nhập nhanh không qua triển khai.
