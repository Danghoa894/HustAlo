# Đề xuất cập nhật spec — Chia sẻ màn hình trong cuộc gọi video (`FR-24` / `G7`)

- **Ngày:** 2026-12-16
- **Người đề xuất:** Thành viên phần B (Realtime & WebRTC)
- **Trạng thái:** Đã triển khai trên nhánh `feat/screen-share` của `HustAlo-client`, chờ chủ dự án duyệt cập nhật `.spec/`.

## 1. Lý do

Theo SRS gốc (`FR-24`) và bảng giao việc phần B (`G7`), chia sẻ màn hình là hạng mục `Should` cho cuộc gọi video 1-1. Hiện `.spec/product_requirements.md` §1.3 đang xếp chia sẻ màn hình vào mục "Ngoài phạm vi MVP".

## 2. Đề xuất thay đổi spec

1. **`.spec/product_requirements.md`:**
   - Mục §1.3: tách "chia sẻ màn hình" ra khỏi danh sách ngoài phạm vi MVP.
   - Bổ sung yêu cầu `FR-CALL-011` (tương ứng `FR-24` / `G7`): trong cuộc gọi `VIDEO` ở trạng thái `CONNECTED`, người dùng có thể bật/tắt chia sẻ màn hình trên các trình duyệt hỗ trợ `navigator.mediaDevices.getDisplayMedia`.
   - Quy tắc:
     - Dùng `RTCRtpSender.replaceTrack` thay thế video track hiện tại (không cần renegotiate SDP, không ngắt cuộc gọi).
     - Khi người dùng bấm nút "Dừng chia sẻ màn hình" trên UI hoặc bấm "Stop sharing" trên thanh trình duyệt (`track.onended`), hệ thống tự động dừng screen track và khôi phục camera gốc (tôn trọng trạng thái `camEnabled`).
     - Nếu người dùng bấm Hủy ở hộp thoại chọn màn hình của trình duyệt, giữ nguyên cuộc gọi bình thường.
     - Khi kết thúc cuộc gọi (`close()`), dừng sạch cả screen track lẫn camera track.
2. **`.spec/ui_ux_spec.md` (§3.7):**
   - Bổ sung nút "Chia sẻ màn hình" / "Dừng chia sẻ màn hình" trong `CallControls` khi `callType === 'VIDEO'`, `status === 'CONNECTED'` và trình duyệt hỗ trợ `getDisplayMedia`.
   - Tắt lật gương (`mirror = false`) ở `LocalVideo` khi `screenSharing === true` để nội dung chữ trên màn hình chia sẻ không bị ngược.

## 3. Ảnh hưởng

- **Backend / `@hustalo/shared`:** Không thay đổi (thuần WebRTC `replaceTrack` phía client).
- **Client (`HustAlo-client`):** Đã hoàn thiện trong nhánh `feat/screen-share` với đầy đủ unit test (`screen-share.test.tsx`), pass 88/88 test gọi điện WebRTC, `typecheck` và `eslint --max-warnings 0`.
