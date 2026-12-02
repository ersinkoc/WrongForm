# ADR 0334 — Doldurma kalitesini üretim dağıtımında ölç

Durum: Kabul edildi

## Bağlam

Motor ve bileşen ölçümleri, anonim form belgesinin gerçek yükleme zincirini veya klavye ilerlemesini tek başına kapsamaz.

## Karar

Ayrı PostgreSQL fixture'ı üretim dağıtımını 50 alanlı yayınla açar. CI, Lighthouse mobil Slow 4G simülasyonunda üç gezinmenin ortanca LCP değerini 2.000 ms sınırıyla ölçer. Runtime JS bütçesi, uygulama dağıtımındaki JS dosyalarının gzip toplamında 120.000 bayttır. Paylaşılan modüller ve eklentiler bu toplamın dışındadır ve LCP izine dahildir.

Chromium, 390 pikselde klavye ile iki adımı doldurur ve salt okunur özet açar. Axe WCAG A ve AA denetimlerini açık form ve özet üzerinde çalıştırır. Gönderimin son durumuna ait klavye testi P3-T07 ile bağlanır.

## Sonuçlar

Kalite kontrolü hazır uygulama rotasını ve gerçek yayın bağımlılıklarını ölçer. Lighthouse raporu test sırasında yerelde işlenir.
