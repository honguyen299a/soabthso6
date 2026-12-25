import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { createClients } from '../src/clients.js';
import { createReportApp } from '../src/reporting/app.js';
import { createReportRepository } from '../src/reporting/repository.js';
import { sale } from '../src/reporting/validation.js';
import { createControllers } from '../src/controllers/orders.js';

const sample = () => ({ order_id: 7, created_at: '2026-12-01T00:00:00.000Z', completed_at: '2026-12-02T00:00:00.000Z',
  items: [{ product_id: 1, product_name: 'Bút', total_sold: 2, revenue: '10.10', cost: '6.05', stock: 0 }] });
async function listen(t, app) {
  const server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}
const auth = { Authorization: 'Bearer test', 'Content-Type': 'application/json' };
test('sale: giá là đơn giá, không mất xu; từ chối thiếu giá vốn, trùng sản phẩm, ngày sai', () => {
  const data = sale(sample()); assert.equal(data.orders[0].items[0].unit_price, '10.10'); assert.equal(data.orders[0].items[0].quantity, 2);
  for (const change of [b => b.items.push(b.items[0]), b => delete b.items[0].cost, b => b.items[0].stock = -1,
    b => b.items[0].total_sold = 0, b => b.items = [null], b => b.completed_at = 'bad']) {
    const body = sample(); change(body); assert.throws(() => sale(body), { status: 400 });
  }
});
test('POST cả hai báo cáo dùng cùng sổ đơn: gửi lại không cộng trùng, sửa dữ liệu trả 409', async t => {
  let hash, inserts = 0;
  const db = { beginTransaction: async () => {}, commit: async () => {}, rollback: async () => {}, release() {},
    execute: async (sql, args) => {
      if (sql.includes('SELECT content_hash')) return [hash ? [{ content_hash: hash }] : []];
      if (sql.includes('SELECT order_id')) return [[]];
      if (sql.startsWith('INSERT INTO report_events')) hash = args[1];
      if (sql.startsWith('INSERT INTO report_items')) inserts++;
      return [[]];
    } };
  const repository = createReportRepository({ getConnection: async () => db });
  const base = await listen(t, createReportApp({ pool: {}, clients: {}, ingestKey: 'secret', repository }));
  const post = (kind, body, key = 'secret') => fetch(`${base}/reports/${kind}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Report-Key': key }, body: JSON.stringify(body) });
  assert.equal((await post('orders', sample(), '')).status, 401);
  assert.equal((await (await post('orders', sample())).json()).data.applied, true);
  assert.equal((await (await post('products', sample())).json()).data.applied, false);
  const changed = sample(); changed.items[0].total_sold++;
  assert.equal((await post('orders', changed)).status, 409); assert.equal(inserts, 1);
});
test('client proxy: auth, cấu hình kho, payload, lỗi upstream và kiểm tra báo cáo theo đơn', async t => {
  const calls = [];
  const config = { authVerifyUrl: 'http://auth', productServiceUrl: 'http://product', reportServiceUrl: 'http://report', productStockField: 'quantity', reportIngestKey: 'secret', timeout: 100 };
  const clients = createClients(config, async () => Response.json({ valid: true }));
  let status = 'pending';
  const pool = { execute: async sql => sql.includes('FROM orders') ? [[{ id: 7, status }]] : [[{ product_id: 1, quantity: 2, unit_price: '10.10', product_name: 'Bút' }]] };
  const base = await listen(t, createApp({ pool, clients, config, fetchFn: async (url, options) => {
    calls.push({ url, options }); return Response.json({ data: [] });
  } }));
  assert.equal((await fetch(base)).status, 200);
  assert.deepEqual(await (await fetch(base + '/client-config')).json(), { stockField: 'quantity' });
  assert.equal((await fetch(base + '/api/products')).status, 401);
  const send = (path, method, body) => fetch(base + path, { method, headers: auth, body: body && JSON.stringify(body) });
  assert.equal((await send('/api/products/1', 'PUT', { quantity: -1 })).status, 400);
  assert.equal((await send('/api/products/1', 'PUT', { quantity: 0 })).status, 200);
  assert.equal(calls.at(-1).options.body, '{"quantity":0}');
  assert.equal((await send('/api/reports/orders', 'POST', sample())).status, 409);
  status = 'completed';
  const forged = sample(); forged.items[0].revenue = '0.01';
  assert.equal((await send('/api/reports/orders', 'POST', forged)).status, 400);
  assert.equal((await send('/api/reports/orders', 'POST', sample())).status, 200);
  assert.equal(calls.at(-1).options.headers['X-Report-Key'], 'secret');
  assert.equal((await send('/api/reports/products/1', 'GET')).status, 200);
});
test('tạo đơn rỗng rồi thêm mặt hàng: POST /orders không bắt buộc items', async () => {
  const db = { beginTransaction: async () => {}, commit: async () => {}, rollback: async () => {}, release() {},
    execute: async sql => {
      if (sql.startsWith('INSERT INTO orders')) return [{ insertId: 9 }];
      if (sql.includes('FROM orders')) return [[{ id: 9, status: 'pending', total_amount: '0.00' }]];
      return [[]];
    } };
  const controller = createControllers({ getConnection: async () => db }, {});
  let result;
  const res = { status(code) { assert.equal(code, 201); return this; }, location() { return this; }, json(data) { result = data.data; } };
  await controller.createOrder({ body: { customer_name: 'An', customer_email: 'an@example.com' }, headers: auth }, res);
  assert.equal(result.id, 9); assert.deepEqual(result.items, []);
});
