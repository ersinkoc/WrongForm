# ADR 0648 — Dijitalleştirilen PDF'yi belge taslağında aç

Durum: Kabul edildi

## Bağlam

Dijitalleştirme kaynağı çalışma alanındaki AI işine aittir. Belge düzenleyici aynı formun özel PDF kaynağını kullanır.

## Karar

İşi başlatan ve belge yönetimi yetkisini koruyan kimlik, güncel form revizyonu için açık kopyalama isteği yapar. Sunucu aynı formun PDF kaynağını özel depo, bütünlük ve tarama akışıyla kaydeder. Tekrarlanan istek aynı özel kopyayı ve güncel yerleşimi kullanır.

## Sonuçlar

Düzenleyici önerilen kutuları taslak olarak yükler. PDF kopyası belge izinleriyle erişilir. Yerleşim ancak kullanıcı mevcut yayımlama işlemini yapınca sürümlenir.
