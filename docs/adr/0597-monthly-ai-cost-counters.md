# ADR 0597 — Aylık AI maliyet sayacı

Durum: Kabul edildi

## Bağlam

AI makbuzları maliyeti USD mikrosuyla saklıyor. Faz 5 kuruluş ve ay başına bilinen maliyet sayacını da tanımlıyor.

## Karar

PostgreSQL tetiklemesi fiyatı bilinen kapanan denemenin maliyet farkını aynı kuruluş ve rezervasyon ayı için `ai_cost_micros` sayacına yazar. Rol ve tenant RLS denetimleri normal makbuz ve sayaç erişiminden gelir.

Geçiş, önceki fiyatlı makbuzlardan sayaçları kurup tetiklemeyi takarken makbuz yazılarını kilitler. Geçişten sonra kullanılan eski uygulama süreçlerinin kapanışları da sayaca işlenir.

## Sonuçlar

Raporlar makbuz defterini okumaya devam eder. Başarısız ve iptal edilmiş denemeler fiyatı biliniyorsa maliyete dahil edilir. Kota muafiyeti maliyet kaydını etkilemez.
