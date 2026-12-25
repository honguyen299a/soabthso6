import express from 'express';
import { HttpError } from './errors.js';
import { idParam, objectBody } from './validation.js';

export function storefrontRouter({ clients, pool, config, fetchFn = fetch }) {
  const router = express.Router();
  router.use(async (req, res, next) => { await clients.authenticate(req.headers.authorization); next(); });
  async function upstream(base, path, req, method = 'GET', body, reportWrite = false) {
    let response;
    try {
      response = await fetchFn(`${base.replace(/\/$/, '')}${path}`, {
        method, redirect: 'error', signal: AbortSignal.timeout(config.timeout),
        headers: { Authorization: req.headers.authorization, 'Content-Type': 'application/json',
          ...(reportWrite ? { 'X-Report-Key': config.reportIngestKey } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body)
      });
    } catch { throw new HttpError(503, 'Không nhận được phản hồi dịch vụ. Với thao tác ghi, cần kiểm tra kết quả trước khi gửi lại.'); }
    if (response.status === 204) return null;
    let result;
    try { result = await response.json(); } catch { throw new HttpError(502, 'Dịch vụ trả về dữ liệu không hợp lệ.'); }
    if (!response.ok) throw new HttpError(response.status, result?.error?.message || 'Dịch vụ từ chối yêu cầu.');
    return result;
  }
  router.get('/products', async (req, res) => res.json(await upstream(config.productServiceUrl, '/products', req)));
  router.get('/products/:id', async (req, res) => res.json(await upstream(config.productServiceUrl, `/products/${idParam(req.params.id)}`, req)));
  router.put('/products/:id', async (req, res) => {
    objectBody(req.body);
    const field = config.productStockField;
    const stock = req.body[field];
    if (!Number.isInteger(stock) || stock < 0 || stock > 2147483647) throw new HttpError(400, `${field} phải là số nguyên không âm.`);
    res.json(await upstream(config.productServiceUrl, `/products/${idParam(req.params.id)}`, req, 'PUT', { [field]: stock }));
  });
  for (const kind of ['orders', 'products']) {
    for (const suffix of ['', '/:id']) router.get(`/reports/${kind}${suffix}`, async (req, res) => {
      const path = `/reports/${kind}${req.params.id ? `/${idParam(req.params.id)}` : ''}`;
      res.json(await upstream(config.reportServiceUrl, path, req));
    });
    router.post(`/reports/${kind}`, async (req, res) => {
      if (!config.reportIngestKey) throw new HttpError(503, 'Chưa cấu hình REPORT_INGEST_KEY trên máy chủ.');
      objectBody(req.body);
      const orderId = idParam(String(req.body.order_id));
      const [[order]] = await pool.execute('SELECT * FROM orders WHERE id = ?', [orderId]);
      if (!order || order.status !== 'completed') throw new HttpError(409, 'Chỉ tạo báo cáo cho đơn đã hoàn thành.');
      const [items] = await pool.execute('SELECT * FROM order_items WHERE order_id = ? ORDER BY id', [orderId]);
      if (!Array.isArray(req.body.items) || req.body.items.length !== items.length || items.some(row => {
        const matches = req.body.items.filter(input => input.product_id === row.product_id);
        return matches.length !== 1 || matches[0].total_sold !== row.quantity || String(matches[0].revenue) !== String(row.unit_price) || matches[0].product_name !== row.product_name;
      })) throw new HttpError(400, 'Chi tiết báo cáo không khớp đơn hàng.');
      res.json(await upstream(config.reportServiceUrl, `/reports/${kind}`, req, 'POST', req.body, true));
    });
  }
  return router;
}
