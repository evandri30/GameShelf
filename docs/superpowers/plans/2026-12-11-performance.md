# Performance GameShelf: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Discover (`/games`) dan detail game (`/games/[slug]`) tidak lagi lambat atau error karena RAWG, dan beberapa beban kecil di client/deploy dibuang.

**Architecture:** Cache RAWG kedua di Postgres (stale-while-revalidate, tahan restart dan deploy) di bawah `'use cache'` yang sudah ada. `/games` men-stream grid hasil di dalam `<Suspense>` supaya banner GOTY, search, dan filter tidak menunggu RAWG. Cache gambar `next/image` disimpan di volume Docker.

**Tech Stack:** Next 16.4 (cacheComponents, PPR), Prisma 7 + Postgres 17, Vitest, Playwright, Docker Compose.

**Spec:** bagian "Temuan" di bawah ini (tidak ada spec terpisah).

---

## Temuan (hasil ukur, 2026-12-11)

Diukur dari production build lokal (`next build` + `next start`), DB test di Docker, dan 58 game di shelf.

| Yang diukur | Hasil | Arti |
|---|---|---|
| TTFB semua halaman | 3–10 ms | Shell PPR sudah bagus, tidak perlu disentuh |
| `/shelf`, `/shelf/[slug]`, `/backlog`, `/lists`, `/dashboard`, `/review/[year]`, `/profile`, `/u/[username]` | **15–55 ms** total | DB lokal, query sudah baik. **Bukan bottleneck** |
| `/games` (default, `?page`, `?search`, filter) | **6.35–6.42 s, lalu error** (12/12 request) | RAWG `/games` > 3 s → timeout 2× (3 s + 0.3 s + 3 s) |
| `/games/[slug]` pertama kali | 4.1 s (berhasil) / 6.4 s (gagal) | Kalau berhasil, berikutnya 23 ms (ter-cache) |
| RAWG langsung (curl dan Node fetch) | `/games`: 0.4 s – **35 s**; detail/genres: 0.35–1.4 s, kadang 5–20 s | `cf-cache-status: DYNAMIC`: tidak ada cache CDN, latensi origin long-tail. Bukan soal User-Agent, IPv4/IPv6, atau HTTP/1.1 |
| Error RAWG | tidak di-cache | Setiap kunjungan mengulang 6.3 s yang sama |
| Cache `'use cache'` | in-memory 50 MB, **hilang tiap restart dan tiap deploy** (cache key memuat build ID, lihat `node_modules/next/dist/docs/01-app/03-api-reference/01-directives/use-cache.md`) | Setelah deploy, semua user kena RAWG dingin lagi |
| `/games` | Seluruh halaman (banner GOTY = elemen LCP, search, filter) menunggu `listGames` | LCP ikut lambat walau banner datanya konstanta lokal |
| `next/image` | dingin 0.1–0.67 s/gambar, hangat 2 ms; cache di `.next/cache/images` | Di container prod, folder ini hilang setiap deploy |
| Landing `/` | 13 cover di `CTA` (paling bawah halaman) dimuat `eager`, sekitar 160 KB + 13 request | Bersaing bandwidth dengan hero |
| JS per halaman | sekitar 200 KB gzip (framework); `/auth` dan `/profile` sekitar 237 KB karena zod | Kecil, tidak diprioritaskan |
| Header cache gambar | RAWG `max-age=31536000`, sehingga `/_next/image` juga 1 tahun | Sudah optimal |

**Catatan:** latensi RAWG diukur dari jaringan mesin ini. Ukur ulang dari host produksi (`curl -w "%{time_total}" "https://api.rawg.io/api/games?key=…&page_size=20"` 5×). Task 1 tetap bernilai di mana pun, karena cache yang tidak hilang saat deploy dan "stale saat RAWG error" tidak bergantung lokasi.

## Global Constraints

- Jangan commit atau push. User commit sendiri (lihat memory). Setiap task berakhir dengan menunjukkan diff.
- AGENTS.md: sebelum menulis kode Next, baca guide yang relevan di `node_modules/next/dist/docs/`.
- API key RAWG tidak boleh masuk ke cache key, DB, atau log.
- Integration test dijalankan lewat Docker (`docker compose --profile test run --rm --build test …`). Password DB di `.env.test` tidak cocok dengan container Postgres yang sedang jalan, jadi run dari host gagal.
- Unit test: `npx vitest run --project unit`. Pola yang dipakai: `vi.mock`, `vi.stubGlobal("fetch")` (lihat `tests/unit/rawg.test.ts`).

## Review Focus

1. Query yang belum pernah dilihat dan RAWG lambat/mati: user menunggu maksimal sekitar 8 s lalu melihat UI error yang sudah ada, bukan menggantung. Test: `does not retry a timeout` (Task 1).
2. DB tidak bisa diakses (termasuk `next build` di Docker yang memakai `DATABASE_URL` palsu): baca/tulis cache gagal diam-diam dan halaman tetap fetch langsung ke RAWG. Test: `still loads when the cache cannot be read` (Task 1).
3. API key tidak bocor ke tabel cache. Test: `builds the cache key without the API key` (Task 1).
4. Data basi: baris stale dikembalikan seketika dan baris benar-benar diperbarui di background; refresh yang gagal tidak menghapus data lama. Test: `returns a stale row at once and refreshes it` dan `keeps the stale row when the refresh fails` (Task 1).
5. Banyak request bersamaan untuk key yang dingin: hanya satu panggilan RAWG. Test: `loads once for concurrent misses` (Task 1).

---

### Task 1: Cache RAWG di Postgres (stale-while-revalidate) + timeout yang masuk akal

Dampak terbesar: setiap query yang pernah dilihat sekali (oleh user mana pun, sebelum restart atau deploy) dilayani dari DB dalam hitungan ms, dan RAWG yang mati jadi tidak terlihat.

**Files:**
- Modify: `prisma/schema.prisma` (model baru di bawah `RateLimit`)
- Create: `prisma/migrations/20261211100000_rawg_cache/migration.sql`
- Create: `src/lib/rawg-cache.ts`
- Modify: `src/lib/rawg.ts:23-150`
- Modify: `tests/helpers/db.ts:6` (tambah `"RawgCache"` ke `TRUNCATE`)
- Create: `tests/integration/rawg-cache.test.ts`
- Modify: `tests/unit/rawg.test.ts`

**Interfaces:**
- Produces: `withRawgCache<T>(key: string, load: () => Promise<T>): Promise<T>` di `src/lib/rawg-cache.ts`. Konstanta `FRESH_MS = 6 * 60 * 60 * 1000` dan `PRUNE_AFTER_MS = 30 * 24 * 60 * 60 * 1000`.
- Signature fungsi export di `rawg.ts` **tidak berubah**.

- [ ] **Step 1: Schema dan migration**

```prisma
// RAWG answers, kept across restarts and deploys; served stale while a refresh runs (src/lib/rawg-cache.ts)
model RawgCache {
  key       String   @id
  data      Json
  fetchedAt DateTime

  @@index([fetchedAt])
}
```

```sql
CREATE TABLE "RawgCache" ("key" TEXT NOT NULL, "data" JSONB NOT NULL, "fetchedAt" TIMESTAMP(3) NOT NULL, CONSTRAINT "RawgCache_pkey" PRIMARY KEY ("key"));
CREATE INDEX "RawgCache_fetchedAt_idx" ON "RawgCache"("fetchedAt");
```

Lalu `npx prisma generate`, dan tambah `"RawgCache"` ke `resetDb()`.

- [ ] **Step 2: Tulis integration test yang gagal** (`tests/integration/rawg-cache.test.ts`, `beforeEach(resetDb)`, `vi.spyOn(Math, "random").mockReturnValue(0.5)` seperti `rate-limit.test.ts`)

```ts
it("loads and stores on a miss")              // load dipanggil 1×, hasil === data, baris "k" ada dengan data sama
it("returns a fresh row without loading")      // panggil 2×; load 1×
it("returns a stale row at once and refreshes it")
    // seed baris {data:{v:1}, fetchedAt: now - FRESH_MS - 1000}; load → {v:2}
    // expect(await withRawgCache("k", load)).toEqual({ v: 1 })
    // await vi.waitFor(async () => expect((await prisma.rawgCache.findUnique({where:{key:"k"}}))?.data).toEqual({ v: 2 }))
it("keeps the stale row when the refresh fails")   // load reject → hasil {v:1}, tidak throw, baris tetap {v:1}
it("throws on a miss when the load fails")         // rejects.toThrow
it("loads once for concurrent misses")             // Promise.all 2 panggilan → load 1×
it("still loads when the cache cannot be read")    // vi.spyOn(prisma.rawgCache, "findUnique").mockRejectedValue(new Error("db down")) → resolves data dari load
```

- [ ] **Step 3: Jalankan, pastikan gagal**

Run: `docker compose --profile test run --rm --build test npx vitest run --project integration tests/integration/rawg-cache.test.ts`
Expected: FAIL, `Cannot find module '@/lib/rawg-cache'`

- [ ] **Step 4: Implementasi `withRawgCache` di `src/lib/rawg-cache.ts`**

Algoritmanya (bodinya ditulis implementer):

```
inFlight = Map<string, Promise<unknown>>          // dedupe per key, dihapus di finally
refresh(key, load): inFlight[key] ??= load() lalu upsert {key, data, fetchedAt: now}; error upsert → console.error, data tetap dikembalikan
withRawgCache(key, load):
  row = findUnique(key) — error → console.error, anggap miss
  row segar (now - fetchedAt < FRESH_MS) → return row.data
  row basi → refresh(key, load).catch(() => {}); return row.data   // tanpa await
  miss → return await refresh(key, load)
  Math.random() < 0.01 → deleteMany fetchedAt < now - PRUNE_AFTER_MS (fire-and-forget, seperti rate-limit.ts)
```

Tambahkan comment: `// shortcut: the background refresh is a floating promise; fine on a long-lived next start / Docker server, upgrade to after() if this ever runs serverless`.

- [ ] **Step 5: Jalankan, pastikan lulus** (command yang sama). Expected: 7 passed.

- [ ] **Step 6: Tulis unit test yang gagal di `tests/unit/rawg.test.ts`**

Di atas import (`vi.hoisted` wajib, karena `vi.mock` di-hoist ke atas deklarasi `const`): `const { withRawgCache } = vi.hoisted(() => ({ withRawgCache: vi.fn((_key: string, load: () => Promise<unknown>) => load()) }))` lalu `vi.mock("@/lib/rawg-cache", () => ({ withRawgCache }))`. Tambahkan `withRawgCache.mockClear()` ke `beforeEach`.

```ts
it("builds the cache key without the API key", async () => {
    fetchMock.mockResolvedValueOnce(json(page))
    await listGames()
    expect(withRawgCache.mock.calls[0][0]).toBe("/games?page=1&page_size=20")
})

it("does not retry a timeout", async () => {
    fetchMock.mockRejectedValue(new DOMException("timed out", "TimeoutError"))
    await expect(listGames()).rejects.toMatchObject({ status: 0 })
    expect(fetchMock).toHaveBeenCalledTimes(1)
})
```

Test yang sudah ada (retry 5xx, retry network error, tanpa retry untuk 4xx, 404 → halaman kosong / `null`) harus tetap lulus apa adanya.

- [ ] **Step 7: Jalankan, pastikan gagal:** `npx vitest run --project unit tests/unit/rawg.test.ts`. Expected: 2 failed.

- [ ] **Step 8: Ubah `src/lib/rawg.ts`**
  - `TIMEOUT_MS = 8000`. Di `catch` milik `rawgFetch`, `TimeoutError` langsung `throw new RawgError(0, path)` tanpa retry (RAWG yang lambat jarang jadi cepat kalau diulang, dan retry hanya menggandakan waktu tunggu). Perbarui comment worst case menjadi "~8 s".
  - Setiap fungsi export membungkus "fetch + parse" (**bukan** JSON mentah: `/games` mentah 210 KB, hasil parse zod jauh lebih kecil) dengan `withRawgCache(path + "?" + new URLSearchParams(params), …)`. Key = path + params **tanpa** `key`.
  - Penanganan 404 (`listGames` → halaman kosong, `getGameBySlug` → `null`) tetap **di luar** `withRawgCache`, supaya 404 tidak pernah disimpan.
  - `getGameStoreLinks`: cache hanya hasil `StoreLinksSchema.parse(...).results`. Join dengan `stores` tetap di luar cache.
  - `'use cache'` / `cacheLife` / `cacheTag` tetap seperti sekarang (lapisan memori di depan DB).

- [ ] **Step 9: Jalankan unit + integration, pastikan lulus**

Run: `npx vitest run --project unit` lalu `docker compose --profile test run --rm --build test`
Expected: semua PASS.

- [ ] **Step 10: Verifikasi nyata**

`npm run build && npm run start -- -p 3100` (env DB yang benar). Buka `/games?search=hades` 2×, lalu restart server dan buka lagi. Expected: kunjungan pertama ≤ sekitar 8 s, setelah restart < 100 ms, dan `SELECT key, "fetchedAt" FROM "RawgCache"` berisi `/games?page=1&page_size=20&search=hades` tanpa API key. Log server tidak berisi error dari refresh background.

---

### Task 2: `/games` tidak menunggu RAWG untuk banner, search, dan filter

Banner GOTY adalah elemen LCP `/games` dan datanya konstanta lokal. Saat ini ia menunggu `listGames`. Setelah task ini, hanya grid dan pagination yang menunggu.

**Files:**
- Modify: `src/app/games/page.tsx`
- Modify: `src/components/games/SearchBar.tsx:11,16,104-108`

**Interfaces:**
- Consumes: `listGames`, `getGenres`, `getParentPlatforms` (signature tidak berubah).
- Produces: prop `SearchBar` berubah dari `totalGames: number` menjadi `count: React.ReactNode`. Satu-satunya caller adalah `src/app/games/page.tsx`.

- [ ] **Step 1: Baca** `node_modules/next/dist/docs/01-app/01-getting-started/` bagian streaming / Suspense (AGENTS.md).

- [ ] **Step 2: Ubah page**
  - `const results = listGames(query)` **tanpa await**.
  - `const [genres, platforms] = await Promise.all([getGenres().catch(() => []), getParentPlatforms().catch(() => [])])`: filter yang gagal tidak lagi menjatuhkan seluruh halaman (sekarang `/platforms/lists/parents` yang timeout membuat halaman error).
  - Komponen async lokal `DiscoverResults({ results, query, aboveFold })`: `await Promise.all([results, shelfIndex])` lalu render `GameGrind` + `Pagination` (logika `shelfIndex` lama dipindah ke sini).
  - Komponen async lokal `ResultCount({ results, search })`: render `` `${count.toLocaleString("en-US")} ${search ? "results" : "games"}` ``.
  - Render: `<SearchBar count={<Suspense fallback={null}><ResultCount …/></Suspense>} …/>`, filter, GOTY, lalu `<Suspense fallback={<CardGridSkeleton />}><DiscoverResults …/></Suspense>`.
  - `SearchBar` tetap **di luar** Suspense agar state input saat mengetik tidak ter-reset.

- [ ] **Step 3: Ubah SearchBar.** `<p aria-live="polite">{count}</p>`, hapus format count dari komponen ini.

- [ ] **Step 4: Verifikasi**

Run: `npx tsc --noEmit` dan `npm run lint` → bersih. `npm run test:e2e -- discover` → 5 test lulus (heading, search, filter, pagination, back to results).
Manual: buka `/games?search=<kata acak baru>` (dingin). Expected: banner GOTY, search bar, dan filter langsung tampil, sementara grid menampilkan skeleton sampai RAWG menjawab.

---

### Task 3: Cache `next/image` tidak hilang saat deploy Docker

Setiap gambar yang dioptimasi butuh 0.1–0.67 s CPU dan fetch saat dingin. Sekarang semuanya hilang setiap `up --build`.

**Files:**
- Modify: `Dockerfile` (stage `runner`, sebelum `USER node`)
- Modify: `compose.prod.yaml` (service `app` dan `volumes`)

- [ ] **Step 1:** Di `runner`: `RUN mkdir -p .next/cache && chown node:node .next/cache` (named volume baru mewarisi owner dari folder image; tanpa ini, user `node` tidak bisa menulis).
- [ ] **Step 2:** Di `compose.prod.yaml`: `app.volumes: - nextcache:/app/.next/cache` dan `volumes: nextcache:`.
- [ ] **Step 3: Verifikasi**

Run: `docker compose -f compose.prod.yaml up -d --build`, buka `/games`, lalu `docker compose -f compose.prod.yaml exec app sh -c "ls .next/cache/images | wc -l"` → > 0. Lalu `docker compose -f compose.prod.yaml up -d --force-recreate app`. Jumlahnya tetap sama, dan `curl -sI "<url /_next/image yang sama>"` menunjukkan `X-Nextjs-Cache: HIT`.

(Lewati task ini kalau produksi tidak memakai `compose.prod.yaml`.)

---

### Task 4: Cover collage di landing jangan di-load eager

**Files:**
- Modify: `src/components/CoverCollage.tsx` (prop baru `eager?: boolean`, default `false`)
- Modify: `src/app/auth/page.tsx:14` (beri `eager`, karena di `/auth` collage-nya memang above the fold)

- [ ] **Step 1:** `loading={eager ? "eager" : "lazy"}`, dan `fetchPriority="low"` hanya saat `eager`. Perbarui comment-nya. `CTA.tsx` tidak diubah (default lazy).
- [ ] **Step 2: Verifikasi** dengan `npm run build && npm run start`, lalu `curl -s localhost:3000/ | grep -c 'loading="eager"'` → 0 dan `curl -s localhost:3000/auth | grep -c 'loading="eager"'` → 26.

---

### Task 5 (opsional): Detail game, ambil screenshot / series / store paralel dengan detail

Sekarang ada waterfall: detail dulu (butuh `game.id`), baru 3 section tambahan. RAWG menerima **slug** untuk `/games/{slug}/screenshots`, `/game-series`, dan `/stores` (sudah dicek). Hanya membantu kunjungan dingin. Setelah Task 1 sebagian besar kunjungan sudah hangat, jadi kerjakan hanya kalau masih terasa.

**Files:** `src/lib/rawg.ts`, `src/components/games/GameExtras.tsx`, `src/app/games/[slug]/page.tsx`

**Interfaces:** `getGameScreenshots(slug: string)`, `getGameSeries(slug: string)`, `getGameStoreLinks(slug: string): Promise<{ store_id: number; url: string }[]>` (join dengan `game.stores` pindah ke `StoreLinks`). `Screenshots`, `SeriesRail`, dan `StoreLinks` menerima **promise** yang sudah diberi `.catch(() => [])` dan dibuat di page **sebelum** `await getGameBySlug`.

- [ ] Perbarui test `getGameBySlug`/extras di `tests/unit/rawg.test.ts` agar URL yang diminta memakai slug (`/api/games/portal-2/screenshots`), jalankan sampai gagal, implementasi, lalu jalankan sampai lulus.
- [ ] `npm run test:e2e -- discover` lulus (test "opens a game").

---

## Sengaja tidak dikerjakan (dan alasannya)

- **Query DB / auth per request:** total 15–55 ms dengan 3–4 round trip lokal. Tidak ada yang bisa dimenangkan secara terasa.
- **Ukuran bundle JS:** sekitar 200 KB gzip itu baseline React 19 + Next 16. Kode app sendiri kecil. Zod di `/auth` dan `/profile` (+30 KB gzip) hanya di 2 halaman yang jarang dibuka.
- **Virtualisasi / paginasi shelf:** shelf terbesar di DB dev 58 game; `/shelf` tetap 40 ms (32 KB gzip).
- **`minimumCacheTTL`:** header upstream RAWG sudah 1 tahun, jadi tidak ada efeknya.
- **Prefetch detail RAWG untuk 20 kartu sekaligus:** 20× kuota RAWG per halaman list.
- **Custom `cacheHandlers` untuk `'use cache'`:** tetap hilang setiap deploy (cache key memuat build ID). Task 1 menyelesaikan masalah yang sama dengan lebih sederhana.
