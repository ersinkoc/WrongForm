# ADR 0723 — Akış yayınının grafik denetimleri

Durum: Kabul edildi

## Bağlam

Sözdizimi geçerli bir akış mevcut olmayan bir adımı hedefleyebilir, sonuç karşılamayabilir veya beklemeden dönebilir.

## Karar

Saf doğrulayıcı başlangıç ve geçişleri denetler. Adım kataloğu kabul edilen sonuçları, bekleme özelliğini ve paralel ile birleşme dallarını bildirir. Eklenti ayarı ve ifade denetleyicileri alan yoluyla sorun döndürür.

## Sonuçlar

Yalnız otomatik alt grafikteki döngüler ve paralel dallarla eşleşmeyen birleşmeler yayımlanamaz. Sorunların kodu ve alan yolu hem tasarımcı hem sunucu tarafından kullanılabilir.
