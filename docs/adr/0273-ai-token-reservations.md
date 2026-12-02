# ADR 0273 — Tenant AI token rezervasyonu ve makbuzu

- Durum: Kabul edildi
- Tarih: 2026-12-02

## Bağlam

Model kullanım sayısı çağrı sonunda gelir. Bir tenant aynı anda birkaç sağlayıcı çağrısı yapabilir.

## Karar

PostgreSQL, UTC ayı ve tenant için tahmini giriş ve azami çıkış token'ını tek sayaç satırında atomik ayırır. Tahmin metin ve araç zarfının UTF-8 boyutunu kullanır. Sağlayıcıdan ölçüm geldiğinde rezervasyon gerçek toplamla değiştirilir. Ölçüm yoksa kapasite rezervasyonu ay içinde tutulur.

`ai_usage` aynı işlemde son durum, ölçüm ve varsa maliyeti yazar. Makbuz kilidi ikinci sonuçlandırmayı etkisiz kılar. Maliyet girdi ve çıktı başına milyon token fiyatının mikro-USD cinsinden toplamıdır. Zarf, prompt ve anahtar tutulmaz.

## Sonuçlar

Kota denetimi model çağrısından önce işler. Süreç erken ayrılırsa kota ayrımı korunur. Başka aya taşan bitiş ilk ayın sayacına yazılır. Ölçülen ve fiyatlanmış sonuçlar işaretleriyle ayrılır.
