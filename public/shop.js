const $ = selector => document.querySelector(selector);
let token = '', products = [], cart = new Map(), busy = false, stockField = 'stock';
let flow;
try { flow = JSON.parse(localStorage.getItem('minimart-flow') || 'null'); } catch { flow = { uncertain: 'Không đọc được tiến độ đã lưu', steps: [] }; }
const unwrap = body => body?.data ?? body?.product ?? body;
const currency = value => new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND', maximumFractionDigits: 2 }).format(value);
const minor = value => {
  if (!/^\d+(\.\d{1,2})?$/.test(String(value))) throw new Error('Sản phẩm thiếu giá bán hoặc giá gốc hợp lệ.');
  const [a, b = ''] = String(value).split('.');
  const n = Number(a) * 100 + Number(b.padEnd(2, '0'));
  if (!Number.isSafeInteger(n) || n > 9999999999) throw new Error('Giá vượt giới hạn.');
  return n;
};
function notice(message, error = false) { $('#notice').textContent = message; $('#notice').classList.toggle('error', error); }
function node(tag, text, className) { const el = document.createElement(tag); el.textContent = text; if (className) el.className = className; return el; }
function save() { localStorage.setItem('minimart-flow', JSON.stringify(flow)); renderFlow(); }
async function api(path, method = 'GET', body) {
  if (!token) throw new Error('Vui lòng kết nối bằng access token.');
  const response = await fetch(path, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000) });
  if (response.status === 204) return null;
  const result = await response.json();
  if (!response.ok) throw new Error(result?.error?.message || `HTTP ${response.status}`);
  return unwrap(result);
}
async function run(action) {
  if (busy) return;
  busy = true; renderFlow();
  try { await action(); } catch (error) {
    if (flow && !flow.stockDone && !flow.uncertain) { flow.uncertain = 'Quy trình chưa hoàn tất'; try { save(); } catch {} }
    notice(error.message, true);
  }
  finally { busy = false; renderFlow(); }
}
async function writeStep(label, path, method, body) {
  flow.uncertain = label; save(); // Persist before sending any non-idempotent write.
  const result = await api(path, method, body);
  return result; // Caller saves result and clears marker together.
}
function done(label) { flow.steps.push(label); delete flow.uncertain; save(); }
async function loadProducts() {
  const result = await api('/api/products');
  products = Array.isArray(result) ? result : result.products;
  if (!Array.isArray(products)) throw new Error('GET /products phải trả danh sách sản phẩm.');
  const container = $('#products'); container.replaceChildren();
  for (const p of products) {
    const stock = Number(p.stock ?? p.quantity);
    const card = node('div', '', 'product');
    card.append(node('div', '▧', 'symbol'), node('span', `Còn ${stock} sản phẩm`, 'stock'), node('h3', p.name), node('p', `Mã sản phẩm #${p.id}`), node('strong', currency(p.price)));
    const button = node('button', 'Thêm vào giỏ'); button.disabled = !(stock > 0);
    button.onclick = () => { if (busy || flow) return notice('Hoàn tất quy trình hiện tại hoặc bắt đầu đơn mới.', true); const quantity = (cart.get(Number(p.id)) || 0) + 1; if (quantity > stock) return notice('Số lượng vượt tồn kho.', true); cart.set(Number(p.id), quantity); renderCart(); };
    card.append(button); container.append(card);
  }
  if (!products.length) container.append(node('p', 'Chưa có sản phẩm.', 'empty'));
  notice(`Đã tải ${products.length} sản phẩm.`);
}
function renderCart() {
  $('#cart').replaceChildren(); let total = 0;
  for (const [id, quantity] of cart) {
    const p = products.find(p => Number(p.id) === id); if (!p) continue;
    total += minor(p.price) * quantity;
    const row = node('div', '', 'cart-row'); row.append(node('strong', p.name));
    const controls = node('div', ''); const input = document.createElement('input'); input.type = 'number'; input.min = '1'; input.max = String(p.stock ?? p.quantity); input.value = quantity; input.setAttribute('aria-label', `Số lượng ${p.name}`);
    input.onchange = () => { if (busy || flow) return; const n = Number(input.value); if (!Number.isInteger(n) || n < 1 || n > Number(input.max)) { input.value = quantity; return notice('Số lượng không hợp lệ.', true); } cart.set(id, n); renderCart(); };
    const remove = node('button', '×', 'secondary'); remove.setAttribute('aria-label', `Xóa ${p.name}`); remove.onclick = () => { if (!busy && !flow) { cart.delete(id); renderCart(); } };
    controls.append(input, node('span', currency(minor(p.price) * quantity / 100)), remove); row.append(controls); $('#cart').append(row);
  }
  $('#total').textContent = currency(total / 100);
  if (!cart.size) $('#cart').append(node('p', 'Chọn sản phẩm để bắt đầu.', 'empty'));
}
function renderFlow() {
  $('#buy').disabled = busy || !!flow;
  $('#progress').hidden = !flow;
  if (!flow) return;
  $('#order-info').textContent = flow.order ? `Đơn #${flow.order.id} · ${flow.order.customer_name} · ${currency(flow.order.total_amount)} · ${flow.order.status}` : 'Đang chuẩn bị đơn hàng';
  $('#steps').replaceChildren(...flow.steps.map(label => node('li', label)));
  $('#recovery').hidden = !flow.uncertain;
  if (flow.uncertain) $('#recovery').textContent = `Bước chưa rõ kết quả: ${flow.uncertain}. Kiểm tra đơn và tồn kho qua API; không tự gửi lại thao tác ghi. Tiến độ được giữ trên trình duyệt này.`;
  $('#complete').disabled = busy || !!flow.uncertain || !flow.stockDone || flow.order?.status !== 'pending';
  $('#publish').disabled = busy || flow.order?.status !== 'completed' || !!flow.uncertain;
  $('#reset').disabled = busy;
}
$('#connect').onsubmit = event => { event.preventDefault(); token = $('#token').value.trim().replace(/^Bearer\s+/i, ''); $('#token').value = ''; run(loadProducts); };
$('#reload').onclick = () => run(loadProducts);
$('#checkout').onsubmit = event => { event.preventDefault(); run(async () => {
  if (flow) throw new Error('Đã có quy trình đang lưu.');
  if (!cart.size) throw new Error('Giỏ hàng trống.');
  const details = [];
  for (const [id, quantity] of cart) {
    const p = await api(`/api/products/${id}`); const stock = Number(p.stock ?? p.quantity);
    if (!Number.isInteger(stock) || stock < quantity) throw new Error(`${p.name}: không đủ tồn kho.`);
    minor(p.price); minor(p.cost ?? p.unit_cost);
    details.push({ product_id: id, quantity, cost: p.cost ?? p.unit_cost });
  }
  flow = { steps: [], details }; save();
  flow.order = await writeStep('Tạo đơn hàng', '/orders', 'POST', Object.fromEntries(new FormData(event.target)));
  done(`Đã tạo đơn #${flow.order.id}`);
  for (const item of details) {
    const result = await writeStep(`Thêm sản phẩm #${item.product_id}`, '/order_items', 'POST', { order_id: flow.order.id, product_id: item.product_id, quantity: item.quantity });
    item.unit_price = result.unit_price; item.product_name = result.product_name; done(`Đã thêm ${item.product_name} × ${item.quantity}`);
  }
  flow.order = await api(`/orders/${flow.order.id}`); save();
  for (const item of details) {
    const current = await api(`/api/products/${item.product_id}`);
    const stock = Number(current.stock ?? current.quantity);
    if (!Number.isInteger(stock) || stock < item.quantity) { flow.uncertain = `Thiếu kho sản phẩm #${item.product_id}`; save(); throw new Error('Tồn kho đã thay đổi. Kiểm tra đơn trước khi tiếp tục.'); }
    item.stock = stock - item.quantity;
    await writeStep(`Trừ kho sản phẩm #${item.product_id}`, `/api/products/${item.product_id}`, 'PUT', { [stockField]: item.stock });
    done(`Đã cập nhật tồn kho ${item.product_name}: còn ${item.stock}`);
  }
  flow.stockDone = true; save(); cart.clear(); renderCart();
  notice('Đơn đã tạo và cập nhật kho. Xác nhận khi thanh toán và giao hàng đã hoàn tất.');
}); };
$('#complete').onclick = () => run(async () => {
  flow.order = await writeStep('Hoàn thành đơn hàng', `/orders/${flow.order.id}`, 'PUT', { status: 'completed' });
  flow.completedAt = new Date().toISOString(); done('Đã xác nhận thanh toán và giao hàng');
  notice('Đơn hoàn thành. Có thể tạo báo cáo.');
});
$('#publish').onclick = () => run(async () => {
  // Stable payload allows safe retries when either report call times out.
  flow.report ||= { order_id: flow.order.id, created_at: new Date(flow.order.created_at).toISOString(), completed_at: flow.completedAt,
    items: flow.details.map(item => ({ product_id: item.product_id, product_name: item.product_name, total_sold: item.quantity, revenue: item.unit_price, cost: item.cost, stock: item.stock })) };
  save();
  await api('/api/reports/orders', 'POST', flow.report);
  await api('/api/reports/products', 'POST', flow.report);
  if (!flow.reported) { flow.reported = true; done('Đã tạo báo cáo đơn hàng và sản phẩm'); }
  notice('Báo cáo đã cập nhật. Gửi lại cùng đơn sẽ không cộng trùng doanh thu.');
});
$('#reset').onclick = () => { if (!flow.reported && !confirm('Đơn hoặc báo cáo chưa hoàn tất. Hãy đối soát đơn và kho qua API trước. Xóa tiến độ cục bộ không hủy đơn, không hoàn kho. Tiếp tục?')) return; localStorage.removeItem('minimart-flow'); flow = null; cart.clear(); renderCart(); renderFlow(); notice('Sẵn sàng tạo đơn mới.'); };
for (const button of document.querySelectorAll('[data-tab]')) button.onclick = () => { document.querySelectorAll('.tab').forEach(tab => tab.hidden = tab.id !== button.dataset.tab); document.querySelectorAll('[data-tab]').forEach(b => b.classList.toggle('active', b === button)); };
function table(target, rows, columns, detail) {
  const container = $(target); container.replaceChildren(); if (!rows.length) { container.append(node('p', 'Chưa có dữ liệu.', 'empty')); return; }
  const table = document.createElement('table'), head = document.createElement('tr'); columns.forEach(([, title]) => head.append(node('th', title))); if (detail) head.append(node('th', '')); table.append(head);
  for (const row of rows) { const tr = document.createElement('tr'); for (const [key] of columns) tr.append(node('td', row[key] ?? '—')); if (detail) { const td = node('td', ''); const button = node('button', 'Chi tiết', 'secondary'); button.onclick = () => run(() => detail(row)); td.append(button); tr.append(td); } table.append(tr); } container.append(table);
}
$('#load-orders').onclick = () => run(async () => table('#order-table', await api('/orders'), [['id', 'Mã đơn'], ['customer_name', 'Khách hàng'], ['total_amount', 'Tổng tiền'], ['status', 'Trạng thái']], async row => { $('#order-detail').hidden = false; $('#order-detail').textContent = JSON.stringify(await api(`/orders/${row.id}`), null, 2); }));
$('#load-reports').onclick = () => run(async () => { const kind = $('#report-kind').value, id = $('#report-id').value; if (id && !/^[1-9]\d*$/.test(id)) throw new Error('ID phải là số nguyên dương.'); const data = await api(`/api/reports/${kind}${id ? `/${id}` : ''}`); table('#report-table', Array.isArray(data) ? data : [data], [[kind === 'products' ? 'product_id' : 'order_id', 'ID'], [kind === 'products' ? 'product_name' : 'status', kind === 'products' ? 'Sản phẩm' : 'Trạng thái'], ['sold_quantity', 'Đã bán'], ['revenue', 'Doanh thu'], ['cost', 'Giá vốn'], ['profit', 'Lợi nhuận'], ...(kind === 'products' ? [['stock_quantity', 'Tồn kho']] : [])]); });
fetch('/client-config').then(r => r.json()).then(config => { stockField = config.stockField; }).catch(() => notice('Không tải được cấu hình dịch vụ.', true));
renderFlow();
