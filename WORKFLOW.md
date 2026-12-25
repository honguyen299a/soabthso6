# Bài thực hành 4 — Quy trình bán hàng

Giao diện tại **http://localhost:3002**: chọn sản phẩm, giỏ hàng, nhập khách hàng, tạo đơn, trừ kho, xác nhận thanh toán/giao hàng, tạo báo cáo và xem thống kê. Giá bán được lấy lại từ Product Service khi thêm mặt hàng; không tin đơn giá gửi từ client.

## Chạy ứng dụng

Yêu cầu Node.js 22+, MySQL cho Order và Report Service, Auth Service bài trước tại cổng 3000 và Product Service tại cổng 3001. Repository này không chứa hai dịch vụ Auth/Product; cần khởi động mã nguồn bài trước.

```powershell
npm.cmd ci
# Chỉ sao chép nếu chưa có .env:
Copy-Item .env.example .env
docker compose up -d --wait
npm.cmd run db:init
npm.cmd run report:db:init
npm.cmd start
```

Trong terminal thứ hai: `npm.cmd run report:start`. Nếu dùng MySQL có sẵn, bỏ lệnh Docker và chỉnh các biến DB trong `.env`. Chạy lại `report:db:init` cả với database đã có để tạo bảng mới `report_events`.

Cấu hình `REPORT_INGEST_KEY` giống nhau cho hai dịch vụ. Đây là khóa ghi báo cáo, chỉ máy chủ giữ; giao diện không yêu cầu nhập khóa này. `REPORT_SERVICE_URL` mặc định `http://localhost:3003`. Nếu API sản phẩm nhận `quantity` thay vì `stock`, đặt `PRODUCT_STOCK_FIELD=quantity`.

Product Service cần hỗ trợ:

| API | Hợp đồng |
|---|---|
| GET `/products` | Mảng sản phẩm hoặc `{data:[...]}` / `{products:[...]}` |
| GET `/products/:id` | `{id,name,price,cost,stock}`; chấp nhận `unit_cost` thay `cost`, `quantity` thay `stock`, envelope `data`/`product` |
| PUT `/products/:id` | Nhận `{stock: số_nguyên_không_âm}` hoặc `{quantity: ...}` theo cấu hình; trả JSON hoặc 204 |

`cost` là giá gốc **một đơn vị**, bắt buộc có, kể cả bằng 0. Client chụp giá gốc khi bắt đầu mua; giá bán lấy từ phản hồi `POST /order_items`. Giá gốc và tiến độ được lưu cục bộ trong trình duyệt cho bài thực hành, chưa lưu vào Order DB.

## Thử trên trình duyệt

1. Mở http://localhost:3002, nhập access token do Auth Service cấp.
2. Chọn sản phẩm và số lượng, nhập tên/email rồi bấm **Tạo đơn hàng**.
3. Client gọi `POST /orders` chỉ với thông tin khách; tiếp theo gọi `POST /order_items` cho từng sản phẩm; cuối cùng đọc lại kho rồi gọi `PUT /products/:id` với tồn mới = tồn hiện tại − số lượng mua.
4. Khi giả định thanh toán và vận chuyển đã xong, bấm **Xác nhận đã thanh toán & giao hàng**. Client gọi `PUT /orders/:id` với `{"status":"completed"}`.
5. Bấm **Tạo / thử lại báo cáo**. Client gọi cả hai API POST báo cáo; sau đó mở tab **Báo cáo** để xem danh sách hoặc lọc theo ID.
6. Tab **Đơn hàng** có danh sách và chi tiết từng đơn.

Giao diện dùng proxy `/api/products/*` và `/api/reports/*` trên cổng 3002 để gọi liên dịch vụ, không yêu cầu cấu hình CORS. Các API gốc vẫn dùng trực tiếp được qua Postman. Token chỉ giữ trong bộ nhớ trang; tải lại trang cần nhập lại token. Tiến độ đơn lưu trong localStorage, không tự gửi lại thao tác ghi sau khi mất kết nối.

## Kiểm thử bằng Postman

Import [sales-workflow.postman_collection.json](sales-workflow.postman_collection.json). Điền Collection Variables `token`, `report_key`, và các URL thực tế. `quantity` mặc định 1, `stock_field` mặc định `stock`.

Chạy 12 request theo thứ tự bằng Collection Runner trên dữ liệu thực hành. Collection tự lấy ID sản phẩm/đơn, chụp giá, tính tồn kho mới và truyền dữ liệu sang báo cáo. Bước 06 giả lập hoàn tất thanh toán và vận chuyển. Assertions kiểm tra HTTP, số lượng, doanh thu, giá vốn và việc không cộng trùng. Mỗi lần chạy lại toàn collection tạo **đơn mới và trừ kho thêm**. Nếu request ghi timeout/lỗi, phải kiểm tra kết quả ở dịch vụ đích trước khi chạy lại; không có giao dịch phân tán tự động rollback.

## POST báo cáo

`POST :3003/reports/orders` và `POST :3003/reports/products` nhận **cùng bản ghi giao dịch** dưới đây, yêu cầu header `X-Report-Key`. GET báo cáo vẫn dùng Bearer token. Hai POST cập nhật chung dữ liệu nguồn để không cộng doanh thu hai lần.

```json
{
  "order_id": 1,
  "created_at": "2026-12-25T01:00:00.000Z",
  "completed_at": "2026-12-25T02:00:00.000Z",
  "items": [
    {"product_id": 1, "product_name": "Bút", "total_sold": 2,
     "revenue": "10.10", "cost": "6.05", "stock": 8}
  ]
}
```

`revenue` và `cost` đầu vào là **đơn giá** theo cách mô tả của đề. GET trả tổng doanh thu `20.20`, tổng giá vốn `12.10`, lợi nhuận `8.10`, đã bán `2`. Bổ sung `order_id`, tên sản phẩm, thời gian và tồn kho để truy vấn theo đơn, chống trùng và hiển thị báo cáo. Mỗi đơn tối đa 100 sản phẩm, không trùng ID, số lượng > 0, tiền không âm với tối đa 2 chữ số thập phân.

Gửi lại nội dung giống nhau trả `applied:false`; cùng `order_id` nhưng dữ liệu khác trả 409. Lần đầu trả `applied:true`. Dữ liệu được ghi trong transaction MySQL. Proxy của giao diện kiểm tra đơn đã completed và đối chiếu giá bán/số lượng/tên sản phẩm với Order DB trước khi chuyển tiếp.

| API thống kê | Chức năng |
|---|---|
| GET `/reports/orders` | Các đơn có dữ liệu báo cáo |
| GET `/reports/orders/:id` | Báo cáo một đơn |
| GET `/reports/products` | Tổng hợp theo sản phẩm |
| GET `/reports/products/:id` | Báo cáo một sản phẩm |

## Giới hạn của hợp đồng bài thực hành

- PUT kho là phép gán tuyệt đối sau GET, chưa phải trừ kho nguyên tử. Nên chạy lần lượt trên một client thực hành. Nhiều người mua đồng thời có thể gây mất cập nhật; muốn dùng thực tế cần API reserve/commit/release và khóa idempotency ở Product Service.
- Nếu một bước thất bại, những bước trước đó có thể đã được ghi. Giao diện dừng và giữ tiến độ, không tự hoàn kho hay hủy đơn. Cần đối soát qua API. Nút bắt đầu đơn mới chỉ xóa tiến độ cục bộ.
- Khi gọi API thủ công, bên gọi chịu trách nhiệm trừ kho trước khi hoàn thành đơn; API hoàn thành chỉ kiểm tra đơn có mặt hàng và trạng thái hợp lệ. Hủy/xóa đơn không tự hoàn kho.
- localStorage không thay thế sổ giao dịch bền vững phía máy chủ; xóa dữ liệu trình duyệt có thể mất giá vốn đã chụp và tiến độ. Cơ chế hiện tại chưa phân quyền nhân viên/khách hàng và chưa xác minh giá vốn phía server.
- POST báo cáo chỉ chứa đơn đã hoàn tất và các sản phẩm trong đơn. Tồn kho báo cáo là giá trị chụp ở lần mua được gửi báo cáo, không bảo đảm tồn kho trực tiếp khi có giao dịch khác hoặc gửi báo cáo lệch thứ tự. Có thể dùng API snapshot đầy đủ có sẵn để đồng bộ danh mục; không trộn snapshot và POST giao dịch tùy tiện vì snapshot thay thế toàn bộ dữ liệu.

## Kiểm thử tự động

```powershell
node --test --test-isolation=none
```

Bao gồm xác thực, validation, đơn rỗng, proxy kho, đối chiếu báo cáo với đơn và chống cộng trùng khi gọi cả hai POST. Hai bài MySQL integration chỉ chạy khi cấu hình database test theo README và REPORT-SERVICE.md. Các test HTTP mô phỏng dịch vụ bên ngoài, không thay thế kiểm thử với Auth/Product thực tế.
