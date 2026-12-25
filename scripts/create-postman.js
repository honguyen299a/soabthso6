import { writeFile } from 'node:fs/promises';

const item = [];
function request(name, method, url, body, checks = [], report = false) {
  item.push({ name, request: { method, header: [
    { key: 'Authorization', value: 'Bearer {{token}}' }, { key: 'Content-Type', value: 'application/json' },
    ...(report ? [{ key: 'X-Report-Key', value: '{{report_key}}' }] : [])
  ], url, ...(body ? { body: { mode: 'raw', raw: typeof body === 'string' ? body : JSON.stringify(body, null, 2), options: { raw: { language: 'json' } } } } : {}) },
  event: [{ listen: 'test', script: { type: 'text/javascript', exec: [
    'pm.test("HTTP thành công", () => pm.expect(pm.response.code).to.be.oneOf([200, 201, 204]));',
    'if (pm.response.code >= 400) { pm.execution.setNextRequest(null); throw new Error(pm.response.text()); }', ...checks
  ] } }] });
}
request('01 · Chọn sản phẩm', 'GET', '{{product_url}}/products', null, [
  'const body = pm.response.json(); const data = body.data || body; const products = Array.isArray(data) ? data : data.products;',
  'const p = products.find(p => Number(p.stock ?? p.quantity) >= Number(pm.collectionVariables.get("quantity")));',
  'if (!p || (p.cost ?? p.unit_cost) == null) { pm.execution.setNextRequest(null); throw new Error("Cần sản phẩm đủ kho và có cost/unit_cost"); }',
  'pm.collectionVariables.set("product_id", p.id); pm.collectionVariables.set("unit_cost", p.cost ?? p.unit_cost);'
]);
request('02 · Tạo đơn rỗng', 'POST', '{{order_url}}/orders', { customer_name: 'Nguyễn Văn An', customer_email: 'an@example.com' }, [
  'const o = pm.response.json().data; pm.collectionVariables.set("order_id", o.id); pm.collectionVariables.set("created_at", new Date(o.created_at).toISOString());'
]);
request('03 · Thêm sản phẩm vào đơn', 'POST', '{{order_url}}/order_items', '{"order_id":{{order_id}},"product_id":{{product_id}},"quantity":{{quantity}}}', [
  'const i = pm.response.json().data; pm.collectionVariables.set("unit_price", i.unit_price); pm.collectionVariables.set("product_name", i.product_name);'
]);
request('04 · Đọc lại tồn kho', 'GET', '{{product_url}}/products/{{product_id}}', null, [
  'const b = pm.response.json(); const p = b.data || b.product || b; const remaining = Number(p.stock ?? p.quantity) - Number(pm.collectionVariables.get("quantity"));',
  'if (!Number.isInteger(remaining) || remaining < 0) { pm.execution.setNextRequest(null); throw new Error("Thiếu kho: cần đối soát đơn vừa tạo"); }',
  'pm.collectionVariables.set("remaining_stock", remaining);'
]);
request('05 · Cập nhật tồn kho', 'PUT', '{{product_url}}/products/{{product_id}}', '{"{{stock_field}}":{{remaining_stock}}}');
request('06 · Giả lập đã thanh toán và vận chuyển', 'PUT', '{{order_url}}/orders/{{order_id}}', { status: 'completed' }, [
  'pm.collectionVariables.set("completed_at", new Date().toISOString());',
  'const v = name => pm.collectionVariables.get(name);',
  'pm.collectionVariables.set("report_body", JSON.stringify({order_id:Number(v("order_id")),created_at:v("created_at"),completed_at:v("completed_at"),items:[{product_id:Number(v("product_id")),product_name:v("product_name"),total_sold:Number(v("quantity")),revenue:v("unit_price"),cost:v("unit_cost"),stock:Number(v("remaining_stock"))}]}));'
]);
request('07 · Tạo báo cáo đơn hàng', 'POST', '{{report_url}}/reports/orders', '{{report_body}}', [], true);
request('08 · Tạo báo cáo sản phẩm (không cộng trùng)', 'POST', '{{report_url}}/reports/products', '{{report_body}}', [
  'pm.test("Không cộng trùng đơn", () => pm.expect(pm.response.json().data.applied).to.eql(false));'
], true);
request('09 · Danh sách báo cáo đơn', 'GET', '{{report_url}}/reports/orders');
request('10 · Báo cáo đơn vừa mua', 'GET', '{{report_url}}/reports/orders/{{order_id}}', null, [
  'const d = pm.response.json().data; const v = n => Number(pm.collectionVariables.get(n));',
  'pm.test("Số lượng và doanh thu đúng", () => { pm.expect(Number(d.sold_quantity)).to.eql(v("quantity")); pm.expect(Number(d.revenue)).to.be.closeTo(v("quantity") * v("unit_price"), 0.001); });',
  'pm.test("Giá vốn đúng", () => pm.expect(Number(d.cost)).to.be.closeTo(v("quantity") * v("unit_cost"), 0.001));'
]);
request('11 · Danh sách báo cáo sản phẩm', 'GET', '{{report_url}}/reports/products');
request('12 · Báo cáo sản phẩm đã chọn', 'GET', '{{report_url}}/reports/products/{{product_id}}');
const collection = { info: { name: 'BTH4 · Quy trình mua hàng', description: 'Chạy tuần tự trên dữ liệu thực hành. Mỗi lần chạy tạo đơn mới và trừ kho. Khi lỗi ghi/timeout, dừng để đối soát trước khi chạy lại. Bước 06 giả lập thanh toán và giao hàng đã thành công.', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
  variable: Object.entries({ product_url: 'http://localhost:3001', order_url: 'http://localhost:3002', report_url: 'http://localhost:3003', token: '', report_key: '', stock_field: 'stock', quantity: '1' }).map(([key, value]) => ({ key, value })), item };
await writeFile(new URL('../sales-workflow.postman_collection.json', import.meta.url), JSON.stringify(collection, null, 2) + '\n');
