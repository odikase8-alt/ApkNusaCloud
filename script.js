// ==========================================
// 1. INISIALISASI SUPABASE
// ==========================================
const supabaseUrl = 'https://dvnllkmsusxhxeafqfgq.supabase.co'; 
// ↓↓↓ GANTI BARIS DI BAWAH INI DENGAN KUNCI PANJANG ANDA DARI SUPABASE ↓↓↓
const supabaseKey = 'PASTE_KUNCI_ASLI_ANDA_DI_SINI'; 

const { createClient } = supabase;
const db = createClient(supabaseUrl, supabaseKey);

// ==========================================
// 2. STATE GLOBAL
// ==========================================
let currentUser = null;
let items = [];
let transactions = [];
let cart = [];
let selectedTxForPrint = null;

// ==========================================
// 2B. HELPER FOTO PRODUK
// ==========================================
const STORAGE_BUCKET = 'foto-produk';
const CATEGORY_ICON = { Elektronik: '🔌', Aksesoris: '🎧', Perlengkapan: '📦', Lainnya: '🛍️' };

function escapeHtml(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// Gambar cadangan (SVG) bila barang belum punya foto atau URL gagal dimuat
function placeholderImage(kategori) {
  const icon = CATEGORY_ICON[kategori] || CATEGORY_ICON.Lainnya;
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="150" viewBox="0 0 200 150">'
    + '<rect width="200" height="150" fill="#e8eefb"/>'
    + '<text x="100" y="88" font-size="56" text-anchor="middle">' + icon + '</text></svg>';
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}

function imgError(el) {
  el.onerror = null;
  el.src = placeholderImage(el.dataset.kat);
}

function productImg(item, cls) {
  const src = (item && item.gambar) ? item.gambar : placeholderImage(item && item.kategori);
  const kat = escapeHtml(item && item.kategori);
  return '<img class="' + cls + '" src="' + escapeHtml(src) + '" alt="Foto ' + escapeHtml(item && item.nama)
    + '" data-kat="' + kat + '" onerror="imgError(this)" />';
}

// Kecilkan gambar (maks 600px) lalu ubah ke Blob JPEG
function resizeImageToBlob(file, maxSize = 600, quality = 0.82) {
  return new Promise((resolve, reject) => {
    if (!file || !file.type.startsWith('image/')) return reject(new Error('File harus berupa gambar.'));
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Gagal membaca file gambar.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Gambar tidak dapat dibuka.'));
      img.onload = () => {
        const ratio = Math.min(1, maxSize / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * ratio);
        canvas.height = Math.round(img.height * ratio);
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        canvas.toBlob(b => b ? resolve(b) : reject(new Error('Gagal memproses gambar.')), 'image/jpeg', quality);
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(new Error('Gagal membaca gambar.'));
    r.readAsDataURL(blob);
  });
}

// Unggah ke Supabase Storage; jika bucket belum siap, simpan sebagai data URL
async function uploadProductImage(file) {
  const blob = await resizeImageToBlob(file);
  const path = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
  const { error } = await db.storage.from(STORAGE_BUCKET).upload(path, blob, { contentType: 'image/jpeg' });
  if (!error) {
    const { data } = db.storage.from(STORAGE_BUCKET).getPublicUrl(path);
    if (data && data.publicUrl) return data.publicUrl;
  }
  console.warn('Upload ke Storage gagal, memakai data URL:', error && error.message);
  return blobToDataUrl(blob);
}

// Tunggu semua foto di area cetak selesai dimuat (maks. 3 detik) sebelum mencetak
function printAfterImages() {
  const pending = Array.from(document.querySelectorAll('#printArea img')).filter(i => !i.complete);
  if (pending.length === 0) return window.print();
  const loaded = Promise.all(pending.map(i => new Promise(r => { i.onload = r; i.onerror = r; })));
  const timeout = new Promise(r => setTimeout(r, 3000));
  Promise.race([loaded, timeout]).then(() => window.print());
}

function isValidImageUrl(url) {
  return /^https?:\/\//i.test(url) || /^data:image\//i.test(url);
}

// ==========================================
// 3. AUTHENTIKASI (LOGIN / LOGOUT)
// ==========================================
function switchAuthTab(tab) {
  document.getElementById('loginForm').classList.toggle('hidden', tab !== 'login');
  document.getElementById('registerForm').classList.toggle('hidden', tab !== 'register');
  document.getElementById('tabLoginBtn').classList.toggle('active', tab === 'login');
  document.getElementById('tabRegisterBtn').classList.toggle('active', tab === 'register');
}

function handleLogin(e) {
  e.preventDefault();
  const username = document.getElementById('loginUsername').value;
  const role = username.toLowerCase().includes('admin') ? 'admin' : 'kasir';
  currentUser = { name: username, role: role };
  showApp();
}

function fillDemoCredentials(role) {
  document.getElementById('loginUsername').value = role;
  document.getElementById('loginPassword').value = '123456';
  document.getElementById('loginForm').dispatchEvent(new Event('submit'));
}

function handleLogout() {
  currentUser = null;
  document.getElementById('appShell').classList.add('hidden');
  document.getElementById('authScreen').classList.remove('hidden');
}

function showApp() {
  document.getElementById('authScreen').classList.add('hidden');
  document.getElementById('appShell').classList.remove('hidden');
  document.getElementById('currentUserName').innerText = currentUser.name;
  document.getElementById('currentUserRole').innerText = currentUser.role.toUpperCase();
  fetchDataFromSupabase();
}

// ==========================================
// 4. FETCH DATA DARI SUPABASE
// ==========================================
async function fetchDataFromSupabase() {
  // Ambil data dari tabel 'barang'
  const { data: barangData, error: errBarang } = await db.from('barang').select('*').order('id', { ascending: true });
  if (errBarang) {
    console.error("Gagal mengambil data barang:", errBarang.message);
  } else {
    items = barangData || [];
  }

  // Ambil data dari tabel 'transaksi'
  const { data: txData, error: errTx } = await db.from('transaksi').select('*').order('tanggal', { ascending: false });
  if (errTx) {
    console.error("Gagal mengambil data transaksi:", errTx.message);
  } else {
    transactions = txData || [];
  }

  // Ambil detail item per transaksi (beserta foto produk)
  const { data: detailData, error: errDetail } = await db.from('detail_transaksi').select('*');
  if (errDetail) {
    console.warn("Tabel detail_transaksi belum tersedia:", errDetail.message);
  } else {
    const byInvoice = {};
    (detailData || []).forEach(d => {
      const master = items.find(i => i.id === d.barang_id);
      if (master) {
        d.kategori = master.kategori;
        if (!d.gambar) d.gambar = master.gambar;
      }
      (byInvoice[d.invoice] = byInvoice[d.invoice] || []).push(d);
    });
    transactions.forEach(tx => { tx.items = byInvoice[tx.invoice] || []; });
  }

  renderAll();
}

function renderAll() {
  renderItemsTable();
  renderPosCatalog();
  renderTransactionsTable();
  updateDashboardStats();
  updateLowStockTable();
}

// ==========================================
// 5. CRUD BARANG (TAMBAH / EDIT / HAPUS)
// ==========================================
async function saveItem(e) {
  e.preventDefault();
  const id = document.getElementById('editItemId').value;
  const btn = document.getElementById('itemSaveBtn');
  const file = document.getElementById('itemImageFile').files[0];
  const url = document.getElementById('itemImageUrl').value.trim();
  const current = document.getElementById('itemImageCurrent').value;

  if (!file && !url && !current) return alert("Foto produk wajib diisi (unggah file atau tempel URL gambar).");
  if (!file && url && !isValidImageUrl(url)) return alert("URL gambar harus diawali http:// atau https://");

  btn.disabled = true;
  btn.innerText = 'Menyimpan...';
  try {
    let gambar = current;
    if (file) gambar = await uploadProductImage(file);
    else if (url) gambar = url;

    const newItem = {
      kode: document.getElementById('itemCode').value,
      nama: document.getElementById('itemName').value,
      kategori: document.getElementById('itemCategory').value,
      harga: parseInt(document.getElementById('itemPrice').value),
      stok: parseInt(document.getElementById('itemStock').value),
      gambar: gambar
    };

    if (id) {
      // Proses Edit
      const { error } = await db.from('barang').update(newItem).eq('id', id);
      if (error) alert("Gagal update barang: " + error.message);
    } else {
      // Proses Tambah Baru
      const { error } = await db.from('barang').insert([newItem]);
      if (error) alert("Gagal simpan barang: " + error.message);
    }
  } catch (err) {
    alert("Gagal memproses foto: " + err.message);
  } finally {
    btn.disabled = false;
    btn.innerText = 'Simpan Barang';
  }

  closeItemModal();
  fetchDataFromSupabase();
}

async function quickAddItem(e) {
  e.preventDefault();
  if(items.length >= 50) return alert("Kapasitas maksimal 50 barang tercapai!");

  const file = document.getElementById('quickImage').files[0];
  if (!file) return alert("Foto produk wajib diisi.");

  const btn = document.getElementById('btnQuickAdd');
  btn.disabled = true;
  btn.innerText = 'Menyimpan...';
  const form = e.target;
  try {
    const gambar = await uploadProductImage(file);
    const newItem = {
      kode: document.getElementById('quickCode').value || `BRG-${Math.floor(Math.random()*10000)}`,
      nama: document.getElementById('quickName').value,
      kategori: document.getElementById('quickCategory').value,
      harga: parseInt(document.getElementById('quickPrice').value),
      stok: parseInt(document.getElementById('quickStock').value),
      gambar: gambar
    };
    const { error } = await db.from('barang').insert([newItem]);
    if(error) alert("Gagal menambah barang cepat: " + error.message);
    form.reset();
  } catch (err) {
    alert("Gagal memproses foto: " + err.message);
  } finally {
    btn.disabled = false;
    btn.innerText = '+ Simpan';
  }
  fetchDataFromSupabase();
}

async function deleteItem(id) {
  if(confirm("Yakin ingin menghapus barang ini?")) {
    const { error } = await db.from('barang').delete().eq('id', id);
    if(error) alert("Gagal menghapus: " + error.message);
    fetchDataFromSupabase();
  }
}

function editItem(id) {
  const item = items.find(i => i.id === id);
  if(item) {
    openItemModal();
    document.getElementById('itemModalTitle').innerText = 'Edit Barang';
    document.getElementById('editItemId').value = item.id;
    document.getElementById('itemCode').value = item.kode;
    document.getElementById('itemName').value = item.nama;
    document.getElementById('itemCategory').value = item.kategori;
    document.getElementById('itemPrice').value = item.harga;
    document.getElementById('itemStock').value = item.stok;
    document.getElementById('itemImageCurrent').value = item.gambar || '';
    document.getElementById('itemImageUrl').value = (item.gambar && /^https?:/i.test(item.gambar)) ? item.gambar : '';
    document.getElementById('itemImagePreview').src = item.gambar || placeholderImage(item.kategori);
  }
}

function previewSelectedImage() {
  const file = document.getElementById('itemImageFile').files[0];
  if (!file) return;
  document.getElementById('itemImageUrl').value = '';
  document.getElementById('itemImagePreview').src = URL.createObjectURL(file);
}

function previewImageUrl() {
  const url = document.getElementById('itemImageUrl').value.trim();
  if (isValidImageUrl(url)) {
    document.getElementById('itemImageFile').value = '';
    document.getElementById('itemImagePreview').src = url;
  }
}

// ==========================================
// 6. TRANSAKSI & KERANJANG (POS)
// ==========================================
async function processTransaction() {
  if (cart.length === 0) return alert("Keranjang kosong!");
  
  const buyer = document.getElementById('buyerNameInput').value || 'Umum';
  const method = document.getElementById('paymentMethodSelect').value;
  const total = cart.reduce((sum, item) => sum + (item.harga * item.qty), 0);
  
  const newTx = {
    invoice: `INV-${Date.now()}`,
    pembeli: buyer,
    metode: method,
    total: total,
    kasir: currentUser.name,
    tanggal: new Date().toISOString()
  };

  const { data: txData, error: txErr } = await db.from('transaksi').insert([newTx]).select();
  if(txErr) return alert("Gagal simpan transaksi: " + txErr.message);

  // Simpan rincian item (nama, harga, jumlah, foto) untuk setiap barang yang dibeli
  const details = cart.map(c => ({
    invoice: newTx.invoice,
    barang_id: c.id,
    nama: c.nama,
    harga: c.harga,
    qty: c.qty,
    gambar: c.gambar || null
  }));
  const { error: detErr } = await db.from('detail_transaksi').insert(details);
  if (detErr) {
    console.error("Gagal simpan detail transaksi:", detErr.message);
    alert("Transaksi tersimpan, tetapi rincian item gagal disimpan: " + detErr.message);
  }

  for (let c of cart) {
    const currentItem = items.find(i => i.id === c.id);
    if(currentItem) {
      await db.from('barang').update({ stok: currentItem.stok - c.qty }).eq('id', c.id);
    }
  }

  selectedTxForPrint = { ...newTx, items: [...cart], paid: parseInt(document.getElementById('cashPaidInput').value) || total };
  
  alert("Transaksi Berhasil!");
  cart = [];
  document.getElementById('buyerNameInput').value = '';
  document.getElementById('cashPaidInput').value = 0;
  fetchDataFromSupabase();
  navigateTo('riwayat');
  printReceipt();
}

function addToCart(id) {
  const item = items.find(i => i.id === id);
  const existing = cart.find(c => c.id === id);
  if(existing) {
    if(existing.qty < item.stok) existing.qty++;
    else alert("Stok tidak mencukupi!");
  } else {
    cart.push({ ...item, qty: 1 });
  }
  renderCart();
}

function renderCart() {
  const container = document.getElementById('cartItemsContainer');
  if(!container) return;
  if(cart.length === 0) {
    container.innerHTML = '<div class="empty-box">Keranjang masih kosong. Pilih barang di sebelah kiri.</div>';
    document.getElementById('cartTotalText').innerText = 'Rp 0';
    document.getElementById('changeText').innerText = 'Rp 0';
    return;
  }
  
  let total = 0;
  container.innerHTML = cart.map(c => {
    total += c.harga * c.qty;
    return `
      <div class="cart-item">
        <div class="cart-item-info">
          ${productImg(c, 'thumb')}
          <div>
            <div class="cart-name">${escapeHtml(c.nama)}</div>
            <small>${c.qty} unit × Rp ${c.harga.toLocaleString('id-ID')}</small>
          </div>
        </div>
        <span class="cart-sub">Rp ${(c.harga * c.qty).toLocaleString('id-ID')}</span>
      </div>
    `;
  }).join('');
  document.getElementById('cartTotalText').innerText = `Rp ${total.toLocaleString('id-ID')}`;
  updateCartSummary();
}

function clearCart() {
  if (confirm('Kosongkan keranjang belanja?')) {
    cart = [];
    renderCart();
    document.getElementById('buyerNameInput').value = '';
    document.getElementById('cashPaidInput').value = 0;
  }
}

function updateCartSummary() {
  const total = cart.reduce((sum, item) => sum + (item.harga * item.qty), 0);
  const paid = parseInt(document.getElementById('cashPaidInput').value) || 0;
  document.getElementById('changeText').innerText = `Rp ${(paid - total).toLocaleString('id-ID')}`;
}

// ==========================================
// 7. RENDER UI (TABEL & KATALOG)
// ==========================================
function renderItemsTable() {
  const tbody = document.getElementById('itemsTableBody');
  if(!tbody) return;
  
  const search = document.getElementById('searchItemInput').value.toLowerCase();
  const filterCat = document.getElementById('filterCategorySelect').value;
  
  const filtered = items.filter(i => {
    const matchSearch = i.nama.toLowerCase().includes(search) || i.kode.toLowerCase().includes(search);
    const matchCat = filterCat === 'ALL' || i.kategori === filterCat;
    return matchSearch && matchCat;
  });

  if(filtered.length === 0) {
    tbody.innerHTML = '<tr><td colspan="8" class="empty-cell">Tidak ada barang ditemukan.</td></tr>';
    return;
  }

  tbody.innerHTML = filtered.map(item => `
    <tr>
      <td>${productImg(item, 'thumb')}</td>
      <td>${item.kode}</td>
      <td>${item.nama}</td>
      <td>${item.kategori}</td>
      <td>Rp ${item.harga.toLocaleString('id-ID')}</td>
      <td>${item.stok}</td>
      <td>Rp ${(item.harga * item.stok).toLocaleString('id-ID')}</td>
      <td class="text-right">
        <button class="btn btn-secondary btn-sm" onclick="editItem(${item.id})">Edit</button>
        <button class="btn btn-danger btn-sm" onclick="deleteItem(${item.id})">Hapus</button>
      </td>
    </tr>
  `).join('');
  
  document.getElementById('barangCountLabel').innerText = items.length;
  document.getElementById('quickSlotText').innerText = `Sisa slot: ${50 - items.length} / 50 barang`;
  document.getElementById('navItemCount').innerText = `${items.length}/50`;
}

function renderPosCatalog() {
  const grid = document.getElementById('posCatalogGrid');
  if(!grid) return;
  
  const search = document.getElementById('posSearchInput').value.toLowerCase();
  const filtered = items.filter(i => i.stok > 0 && i.nama.toLowerCase().includes(search));
  
  if(filtered.length === 0) {
    grid.innerHTML = '<div class="empty-box">Barang tidak ditemukan atau stok habis.</div>';
    return;
  }

  grid.innerHTML = filtered.map(item => `
    <div class="pos-item-card" onclick="addToCart(${item.id})">
      ${productImg(item, 'pos-thumb')}
      <h4>${item.nama}</h4>
      <p>Rp ${item.harga.toLocaleString('id-ID')}</p>
      <small>Stok: ${item.stok}</small>
    </div>
  `).join('');
}

function renderTransactionsTable() {
  const tbody = document.getElementById('transactionsTableBody');
  if(!tbody) return;
  
  const search = document.getElementById('searchTxInput').value.toLowerCase();
  const filterPay = document.getElementById('filterPaymentSelect').value;
  const filterDate = document.getElementById('filterDateInput').value;

  const filtered = transactions.filter(tx => {
    const matchSearch = tx.invoice.toLowerCase().includes(search) || tx.pembeli.toLowerCase().includes(search);
    const matchPay = filterPay === 'ALL' || tx.metode === filterPay;
    const matchDate = !filterDate || tx.tanggal.startsWith(filterDate);
    return matchSearch && matchPay && matchDate;
  });
  
  if(filtered.length === 0) {
    tbody.innerHTML = '<tr><td colspan="7" class="empty-cell">Belum ada transaksi sesuai filter.</td></tr>';
    return;
  }

  tbody.innerHTML = filtered.map(tx => {
    const date = new Date(tx.tanggal).toLocaleString('id-ID');
    return `
      <tr>
        <td>${tx.invoice}</td>
        <td>${date}</td>
        <td>${tx.pembeli}</td>
        <td>${tx.metode}</td>
        <td>Rp ${tx.total.toLocaleString('id-ID')}</td>
        <td>${tx.kasir}</td>
        <td class="text-right">
          <button class="btn btn-secondary btn-sm" onclick="showTxDetail('${tx.invoice}')">Detail</button>
        </td>
      </tr>
    `;
  }).join('');
}

function updateDashboardStats() {
  const totalRev = transactions.reduce((sum, t) => sum + t.total, 0);
  document.getElementById('statRevenue').innerText = `Rp ${totalRev.toLocaleString('id-ID')}`;
  document.getElementById('statOrders').innerText = transactions.length;
  document.getElementById('statCapacity').innerText = `${items.length} / 50`;
  document.getElementById('capacityBar').style.width = `${(items.length / 50) * 100}%`;
  
  const lowStock = items.filter(i => i.stok <= 5);
  document.getElementById('statLowStock').innerText = lowStock.length;
  
  document.getElementById('detailCapacity').innerText = `${items.length} / 50 item`;
  document.getElementById('detailTxCount').innerText = `${transactions.length} transaksi`;
}

function updateLowStockTable() {
  const tbody = document.getElementById('lowStockTableBody');
  if(!tbody) return;
  const lowStock = items.filter(i => i.stok <= 5);
  
  if(lowStock.length === 0) {
    tbody.innerHTML = '<tr><td colspan="6" class="empty-cell">Semua stok barang aman.</td></tr>';
    return;
  }
  
  tbody.innerHTML = lowStock.map(item => `
    <tr>
      <td>${productImg(item, 'thumb-sm')}</td>
      <td>${item.kode}</td>
      <td>${item.nama}</td>
      <td>${item.kategori}</td>
      <td>Rp ${item.harga.toLocaleString('id-ID')}</td>
      <td><span class="badge badge-low">${item.stok}</span></td>
    </tr>
  `).join('');
}

// ==========================================
// 8. NAVIGASI & UI TOGGLES
// ==========================================
function navigateTo(page) {
  document.querySelectorAll('.page').forEach(p => p.classList.add('hidden'));
  document.getElementById(`page-${page}`).classList.remove('hidden');
  document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
  const activeBtn = document.querySelector(`.nav-item[data-page="${page}"]`);
  if(activeBtn) activeBtn.classList.add('active');
  
  const titles = {
    dashboard: "Dashboard",
    barang: "Data Barang",
    transaksi: "Transaksi Penjualan",
    riwayat: "Riwayat Transaksi",
    cloud: "Cloud & Deployment"
  };
  document.getElementById('pageTitle').innerText = titles[page] || page;
  toggleSidebar(false);
}

function toggleSidebar(isOpen) {
  const sidebar = document.getElementById('sidebar');
  const overlay = document.getElementById('sidebarOverlay');
  if (isOpen) {
    sidebar.classList.add('open');
    overlay.classList.add('open');
  } else {
    sidebar.classList.remove('open');
    overlay.classList.remove('open');
  }
}

function openItemModal() { 
  document.getElementById('itemForm').reset();
  document.getElementById('editItemId').value = '';
  document.getElementById('itemImageCurrent').value = '';
  document.getElementById('itemImagePreview').src = placeholderImage('Lainnya');
  document.getElementById('itemModalTitle').innerText = 'Tambah Barang';
  document.getElementById('itemModal').classList.remove('hidden'); 
}

function closeItemModal() { document.getElementById('itemModal').classList.add('hidden'); }

// ==========================================
// 9. DETAIL TRANSAKSI & CETAK
// ==========================================
function showTxDetail(invoice) {
  const tx = transactions.find(t => t.invoice === invoice);
  if(!tx) return;
  selectedTxForPrint = tx;
  
  const itemRows = (tx.items && tx.items.length)
    ? tx.items.map(i => `
        <div class="tx-item">
          ${productImg(i, 'thumb')}
          <div class="tx-item-name">${escapeHtml(i.nama)}<small>${i.qty} unit × Rp ${i.harga.toLocaleString('id-ID')}</small></div>
          <div class="tx-item-sub">Rp ${(i.harga * i.qty).toLocaleString('id-ID')}</div>
        </div>`).join('')
    : '<div class="empty-box">Rincian item tidak tersedia untuk transaksi ini.</div>';

  document.getElementById('txDetailBody').innerHTML = `
    <div class="summary-row"><span>Invoice</span><strong>${tx.invoice}</strong></div>
    <div class="summary-row"><span>Pembeli</span><strong>${tx.pembeli}</strong></div>
    <div class="summary-row"><span>Metode</span><strong>${tx.metode}</strong></div>
    <div class="summary-row"><span>Total</span><strong>Rp ${tx.total.toLocaleString('id-ID')}</strong></div>
    <div class="summary-row"><span>Kasir</span><strong>${tx.kasir}</strong></div>
    <div class="summary-row"><span>Waktu</span><strong>${new Date(tx.tanggal).toLocaleString('id-ID')}</strong></div>
    <div class="tx-items-title">Barang yang dibeli</div>
    ${itemRows}
  `;
  document.getElementById('txDetailModal').classList.remove('hidden');
}

function closeTxDetailModal() { document.getElementById('txDetailModal').classList.add('hidden'); }

function printReceipt() {
  if (!selectedTxForPrint) return;
  const tx = selectedTxForPrint;
  
  let itemsHtml = '';
  if(tx.items) {
    tx.items.forEach(i => {
      itemsHtml += `<div class="receipt-item">${productImg(i, 'receipt-thumb')}<span class="receipt-item-name">${escapeHtml(i.nama)} x${i.qty}</span><span>${(i.harga*i.qty).toLocaleString('id-ID')}</span></div>`;
    });
  }

  document.getElementById('printArea').innerHTML = `
    <div class="receipt-doc">
      <div class="receipt-center">
        <h3>NusaCloud Store</h3>
        <p>Jl. Teknologi No. 1</p>
        <div class="receipt-divider"></div>
      </div>
      <div class="receipt-row"><span>Inv:</span><span>${tx.invoice}</span></div>
      <div class="receipt-row"><span>Tgl:</span><span>${new Date(tx.tanggal).toLocaleString('id-ID')}</span></div>
      <div class="receipt-row"><span>Kasir:</span><span>${tx.kasir}</span></div>
      <div class="receipt-divider"></div>
      ${itemsHtml}
      <div class="receipt-divider"></div>
      <div class="receipt-row"><strong>Total</strong><strong>Rp ${tx.total.toLocaleString('id-ID')}</strong></div>
      <div class="receipt-divider"></div>
      <div class="receipt-center"><p>Terima Kasih</p></div>
    </div>
  `;
  printAfterImages();
  closeTxDetailModal();
}

function printSalesReport() {
  const printArea = document.getElementById('printArea');
  let trs = transactions.map(t => `
    <tr>
      <td>${t.invoice}</td>
      <td>${new Date(t.tanggal).toLocaleDateString('id-ID')}</td>
      <td>${t.pembeli}</td>
      <td>${t.total.toLocaleString('id-ID')}</td>
    </tr>
  `).join('');
  
  printArea.innerHTML = `
    <div class="report-doc">
      <div class="report-header">
        <div><h2>NusaCloud Store</h2><p>Laporan Penjualan</p></div>
        <div>Dicetak: ${new Date().toLocaleDateString('id-ID')}</div>
      </div>
      <table class="report-table">
        <thead><tr><th>Invoice</th><th>Tanggal</th><th>Pembeli</th><th>Total</th></tr></thead>
        <tbody>${trs}</tbody>
      </table>
    </div>
  `;
  printAfterImages();
}

function printInventoryReport() {
  const printArea = document.getElementById('printArea');
  let trs = items.map(i => `
    <tr>
      <td>${productImg(i, 'report-thumb')}</td>
      <td>${i.kode}</td>
      <td>${i.nama}</td>
      <td>${i.kategori}</td>
      <td>${i.stok}</td>
      <td>${i.harga.toLocaleString('id-ID')}</td>
    </tr>
  `).join('');

  printArea.innerHTML = `
    <div class="report-doc">
      <div class="report-header">
        <div><h2>NusaCloud Store</h2><p>Laporan Inventaris Barang</p></div>
        <div>Dicetak: ${new Date().toLocaleDateString('id-ID')}</div>
      </div>
      <table class="report-table">
        <thead><tr><th>Foto</th><th>Kode</th><th>Nama</th><th>Kategori</th><th>Stok</th><th>Harga</th></tr></thead>
        <tbody>${trs}</tbody>
      </table>
    </div>
  `;
  printAfterImages();
}

// ==========================================
// 10. BACKUP & RESET
// ==========================================
function exportBackupJson() {
  const data = { items: items, transactions: transactions };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `backup_nusacloud_${new Date().getTime()}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

function importBackupJson(event) {
  const file = event.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (e) => {
    try {
      const data = JSON.parse(e.target.result);
      alert("Fitur impor JSON ke Supabase sedang disesuaikan. Pastikan tabel Supabase Anda sesuai format.");
    } catch (err) {
      alert('File JSON tidak valid!');
    }
  };
  reader.readAsText(file);
}

async function resetAllData() {
  if (confirm('PERINGATAN: Ini akan menghapus SEMUA data barang dan transaksi di Supabase. Yakin?')) {
    await db.from('barang').delete().neq('id', 0);
    await db.from('transaksi').delete().neq('id', 0);
    fetchDataFromSupabase();
  }
}

function loadSampleData() {
  alert("Data contoh tidak dimuat otomatis ke Supabase. Silakan tambah barang manual.");
}