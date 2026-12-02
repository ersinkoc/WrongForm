# ADR 0263 — Tenant blok kitaplığı ve sürümleri

- Durum: Kabul edildi
- Tarih: 2026-12-02

## Bağlam

Builder katalog sorgusu ve tenant blok tabloları hazır. Blok örnekleri bir sürüme bağlı kalır. Aynı blok üzerinde iki düzenleyici kaydedebilir.

## Karar

Yönetim yolları tenant düzeyinde `blocks:manage` ister. Oluşturma mevcut idempotency kaydını kullanır. Güncelleme blok satırını kilitler, güncel ETag'i doğrular ve değişmez bir fragment sürümü ekler. `DELETE` yalnız arşiv zamanını yazar. Geçmiş sürümler kimlikle okunabilir. Fragment denetimi alt ağaç bütünlüğünü, anahtar kapsamını ve değişken adlarını doğrular. Kayıtlı fragment kaynak `blockRef` bağlantıları taşımaz.

## Sonuçlar

Birbiriyle yarışan düzenlemeler sürüm atlamaz. Arşiv düzenleyici kataloğunu ve yeni eklemeyi etkiler. Var olan form şemaları, blok sürümleri ve yayınlar tutulur. Eklenti blokları mevcut registry akışını kullanır.
