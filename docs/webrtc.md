# HUSTALO — Kiến trúc WebRTC & Signaling (`T7`)

Tài liệu tổng hợp kiến trúc gọi thoại/video 1-1 và chia sẻ màn hình của HUSTALO, phục vụ bảo trì và thuyết trình bảo vệ.

## 1. Kiến trúc tổng thể

Hệ thống tách bạch rõ **kênh điều khiển (Signaling)** và **kênh truyền thông (Media)**:

- **Signaling (Socket.IO qua WSS):** trao đổi trạng thái cuộc gọi (`call:invite`, `call:ringing`, `call:accept`, `call:reject`, `call:cancel`, `call:end`, `call:state`) và thông tin thiết lập kết nối (`call:offer`, `call:answer`, `call:ice-candidate`, `call:ice-restart`). Server không xử lý luồng âm thanh/hình ảnh.
- **Media (WebRTC P2P — DTLS-SRTP):** âm thanh và hình ảnh truyền trực tiếp giữa hai trình duyệt bằng `RTCPeerConnection` (mã hóa bắt buộc ở tầng vận chuyển bởi DTLS-SRTP).
- **STUN / TURN (`coturn` / Xirsys):**
  - **STUN** giúp hai trình duyệt phát hiện địa chỉ IP/cổng công khai (NAT traversal) để nối trực tiếp khi có thể.
  - **TURN** đóng vai trò relay chuyển tiếp gói tin media khi hai máy nằm sau NAT đối xứng (ví dụ 4G ↔ Wi-Fi công ty). Credential TURN là tạm thời (HMAC-SHA1 có TTL ≤ 24 giờ), cấp qua `GET /calls/ice-servers`.
- **Quản lý trạng thái cuộc gọi (Redis + MongoDB):**
  - Redis lưu trạng thái cuộc gọi đang hoạt động, khóa `user:incall` và deadline đổ chuông/reconnect bằng Lua script nguyên tử (`call-invite.lua`, `call-transition.lua`, `call-deadlines-claim.lua`).
  - MongoDB (`callHistory`) lưu lịch sử cuộc gọi và đồng bộ `durationSec` khi chốt kết thúc (`finalize`).

## 2. Luồng Signaling cuộc gọi 1-1

```mermaid
sequenceDiagram
    participant Caller as Caller (Trình duyệt A)
    participant Server as HustAlo Server (Socket.IO + Redis)
    participant Callee as Callee (Trình duyệt B)

    Caller->>Server: GET /calls/ice-servers (STUN + TURN tạm thời)
    Caller->>Server: call:invite { conversationId, callType }
    Server->>Callee: call:incoming { callId, caller, ringExpiresAt }
    Callee->>Server: call:ringing { callId }
    Server->>Caller: call:state { status: RINGING }

    Callee->>Server: GET /calls/ice-servers
    Callee->>Server: call:accept { callId }
    Server->>Caller: call:state { status: ACCEPTED }
    Note over Server,Callee: Các tab khác của Callee nhận call:answered-elsewhere

    Caller->>Caller: createOffer() + setLocalDescription
    Caller->>Server: call:offer { callId, revision: 1, sdp }
    Server->>Callee: call:offer { callId, revision: 1, sdp }
    Callee->>Callee: setRemoteDescription + createAnswer()
    Callee->>Server: call:answer { callId, revision: 1, sdp }
    Server->>Caller: call:answer { callId, revision: 1, sdp }

    par Trao đổi ICE Candidate (có CandidateQueue)
        Caller->>Server: call:ice-candidate
        Server->>Callee: call:ice-candidate
    and
        Callee->>Server: call:ice-candidate
        Server->>Caller: call:ice-candidate
    end

    Note over Caller,Callee: P2P Media (DTLS-SRTP) — status: CONNECTED
    Caller->>Server: call:end { callId, reason: HANGUP }
    Server->>Callee: call:state { status: ENDED, endReason: HANGUP }
```

## 3. Các cơ chế xử lý tình huống biên

| Tình huống                            | Cơ chế xử lý                                                                                                                                                                                                                                   |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Glare (2 bên gọi nhau cùng lúc)**   | Lua `call-invite.lua` gộp thành 1 cuộc gọi duy nhất (`merged: true`), chuyển thẳng sang `ACCEPTED`.                                                                                                                                            |
| **Đổ chuông đa thiết bị**             | Mọi tab của Callee nhận `call:incoming`; tab đầu tiên bấm nghe thắng CAS, các tab còn lại nhận `call:answered-elsewhere`.                                                                                                                      |
| **ICE candidate đến trước SDP**       | `CandidateQueue` (`client/src/lib/webrtc/candidate-queue.ts`) giữ hàng đợi theo `revision` và chỉ `addIceCandidate` sau khi `setRemoteDescription` xong.                                                                                       |
| **Mất mạng / đổi mạng giữa cuộc gọi** | Khi `connectionState` là `disconnected` quá `ICE_DISCONNECTED_GRACE_MS` hoặc `failed`, Caller tạo offer mới với `{ iceRestart: true }` (tăng `revision`, xin credential TURN mới).                                                             |
| **Tắt camera / mất khung hình**       | `setCamEnabled(false)` gọi `sender.replaceTrack(null)` thay vì chỉ đổi `track.enabled`; phía nhận theo dõi `framesReceived` qua `getStats()` để hiển thị avatar khi dừng khung hình.                                                           |
| **Chia sẻ màn hình (`FR-24` / `G7`)** | Dùng `navigator.mediaDevices.getDisplayMedia({ video: true, audio: false })` kết hợp `PeerSession.setScreenTrack()` (`RTCRtpSender.replaceTrack`) mà không cần renegotiate SDP; lắng nghe `screenTrack.onended` để tự động trả lại camera gốc. |

## 4. Giám sát chất lượng & Kiểm thử 4G ↔ Wi-Fi (`T2`)

- `PeerSession` gọi `pc.getStats()` mỗi 2 giây:
  - Tính tỷ lệ mất gói (`inbound-rtp`: `packetsLost / (packetsLost + packetsReceived)`) và `currentRoundTripTime` từ `candidate-pair` đang `nominated` & `succeeded`.
  - Nếu mất gói > 5% hoặc RTT > 400 ms trong 3 mẫu liên tiếp → cảnh báo `"Kết nối yếu"`.
- **Cách xác minh TURN hoạt động qua 2 mạng (4G ↔ Wi-Fi):**
  1. Triển khai server có HTTPS/WSS và mở cổng `coturn` (UDP/TCP 3478 + dải relay).
  2. Thực hiện 20 cuộc gọi video giữa 1 máy dùng 4G và 1 máy dùng Wi-Fi.
  3. Kiểm tra `window.__hustaloCallStats()` (từ `call-stats-hook.ts`): tìm `candidate-pair` có `state === 'succeeded'` và xác nhận `localCandidateType` hoặc `remoteCandidateType` là `relay`.
  4. Tiêu chí đạt: tỷ lệ kết nối thành công ≥ 19/20 (≥ 95%).
