# ADR 0881 — Dizin grup rol eşleme ekranı

Durum: Kabul edildi

## Bağlam

Dizin rol eşlemesi ve seçilebilir grup/rol listeleri yönetim API'sinde hazır.

## Karar

Kuruluş ayarları sıralı eşlemeleri bir kartta düzenler. Grup seçici sunucu araması ve sayfalama kullanır. Rol seçiminde yalnız devredilebilir roller gösterilir. Sıra ve rol düzenlemeleri mevcut çalışma alanı kurallarını taşır. Kaydetme güncel ETag'i kullanır.

## Sonuçlar

Kullanıcı grup kimliği bilmeden kural ekleyebilir. Klavye ve dar ekran aynı ekleme, sıralama ve kaldırma kontrollerini kullanır.
