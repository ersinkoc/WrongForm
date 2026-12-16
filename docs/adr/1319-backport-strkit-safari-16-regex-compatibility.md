# ADR 1319 — Backport the StrKit expression for Safari 16.0

Durum: Kabul edildi

## Bağlam

Paketlenmiş katılımcı formu WebKit 16.0'da `@oxog/strkit` içeren alan modülünü yüklerken düzenli ifade sözdizimi hatası verdi. Safari lookbehind desteğini 16.4'te ekledi. `@oxog/strkit` 1.1.1 ve incelenen 1.3.2 paketlerinde aynı ifade var.

## Karar

Sabit `@oxog/strkit` 1.1.1 sürümünün ESM ve CommonJS dağıtımlarına aynı dar paket yamasını uygula. Sözcük sınırındaki öncü karakteri yakala ve değişen boşlukla birlikte koru. Paket, lisans ve çağıran API'ler mevcut dağıtımda korunur.

## Sonuçlar

Alan modülü, hedef WebKit sürümünde metin dönüşümünü koruyarak ayrıştırılabilir. Upstream StrKit `src/plugins/case/index.ts` dosyasındaki `sentenceCase` ifadesi aynı düzeltmeyi almalıdır. Yama, uyumlu upstream sürümüne geçilince kaldırılabilir.
