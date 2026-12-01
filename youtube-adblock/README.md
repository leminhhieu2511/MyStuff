# YT Ad Shield

Extension chặn quảng cáo YouTube (Manifest V3) cho Chrome, Edge, Brave và Firefox 128+.
Cách làm học theo [NouTube](https://github.com/nonbili/NouTube) và bộ lọc YouTube của uBlock Origin.

## Cách hoạt động (3 lớp)

| Lớp | File | Việc làm |
|---|---|---|
| 1. Lọc dữ liệu | `inject.js` | Chạy trong trang trước script của YouTube. Xoá `adPlacements`, `adSlots`, `playerAds`… khỏi dữ liệu player, và xoá các mục quảng cáo khỏi trang chủ, tìm kiếm, gợi ý, Shorts (qua `ytInitial*`, `fetch`, `XMLHttpRequest`). Player không nhận được lịch quảng cáo nên không phát. |
| 2. Chặn mạng | `rules.json` | Chặn doubleclick, googlesyndication, `/pagead/`, `/api/stats/ads`, `get_midroll_`… |
| 3. Dự phòng | `content.js` + `hide-ads.css` | Ẩn các ô quảng cáo còn sót. Nếu video quảng cáo vẫn chạy (`.ad-showing`): tắt tiếng, tua tới cuối, bấm "Bỏ qua". |

`popup.html` có nút bật/tắt và bộ đếm số quảng cáo đã chặn.

## Cài đặt

### Chrome / Edge / Brave
1. Mở `chrome://extensions` (Edge: `edge://extensions`)
2. Bật **Developer mode**
3. Bấm **Load unpacked** → chọn thư mục `youtube-adblock`
4. Tải lại tab YouTube

### Firefox (128+)
1. Mở `about:debugging#/runtime/this-firefox`
2. **Load Temporary Add-on…** → chọn `manifest.json`
   (cách này mất khi đóng Firefox; muốn cài cố định thì phải ký qua addons.mozilla.org)

## Sửa sau khi chỉnh code
Vào trang extensions và bấm nút ↻ (Reload) của YT Ad Shield, rồi tải lại tab YouTube.

## Giới hạn
- YouTube thường xuyên thay đổi để chống adblock. Khi quảng cáo quay lại, thường chỉ cần cập nhật
  danh sách khoá hoặc selector trong `inject.js` và `hide-ads.css`.
- Không nên chạy song song với uBlock Origin hoặc AdGuard, vì hai bên có thể can thiệp lẫn nhau.
