-- ============================================================
-- NusaCloud Store: dukungan FOTO PRODUK
-- Jalankan sekali di Supabase > SQL Editor > New query > Run
-- ============================================================

-- 1) Kolom foto pada tabel barang
alter table barang add column if not exists gambar text;

-- 2) Tabel rincian item per transaksi (sesuai ERD: TRANSACTION_ITEMS)
create table if not exists detail_transaksi (
  id         bigint generated always as identity primary key,
  invoice    text    not null,
  barang_id  bigint,
  nama       text,
  harga      integer,
  qty        integer,
  gambar     text
);

alter table detail_transaksi enable row level security;
drop policy if exists "akses detail_transaksi" on detail_transaksi;
create policy "akses detail_transaksi" on detail_transaksi
  for all using (true) with check (true);

-- 3) Bucket penyimpanan foto (publik agar bisa tampil di GitHub Pages)
insert into storage.buckets (id, name, public)
values ('foto-produk', 'foto-produk', true)
on conflict (id) do nothing;

drop policy if exists "akses foto-produk" on storage.objects;
create policy "akses foto-produk" on storage.objects
  for all using (bucket_id = 'foto-produk') with check (bucket_id = 'foto-produk');
