# 0068 — İzomorfik motor doğrulaması

Durum: Kabul edildi

## Bağlam

Kural motoru aynı şema, bağlam ve düzenleme dizisi için Node ve desteklenen tarayıcılarda aynı durumu üretir. Faz 1'in eklenti uçtan uca testi ayrı bir bağımlılık zincirine sahiptir.

## Karar

Playwright, fast-check tarafından sabit tohumla üretilen aynı 5.000 senaryoyu Chromium, Firefox ve WebKit'te çalıştırır. Vite test sürücüsünü tarayıcıya paketler. Node aynı sürücüyü doğrudan çağırır. Her durumun Map girdileri JSON serileştirmesinde korunur. Playwright ve Vite erişimi motorun uçtan uca test diziniyle sınırlıdır.

## Sonuçlar

Motor karşılaştırması `pnpm test:isomorphic` ile kendi başına ve CI'da çalışır. Fark halinde tohum ile senaryo ve anlık durum indeksleri tekrar üretim için raporlanır.
