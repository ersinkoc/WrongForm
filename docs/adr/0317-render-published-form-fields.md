# ADR 0317 — Yayınlanan alanları tarayıcıda çalıştır

Durum: Kabul edildi

## Bağlam

Dolduran, yönetim önizlemesi yerine yayınlanan şemayı kendi oturum bağlamıyla kullanır.

## Karar

Tarayıcı bootstrap içindeki runtime katkısının adı, adresi ve özeti belgede bulunan import map girdisiyle eşleşirse bare specifier ile yükler. Kayıt defteri ve form motoru renderer’ın public API’sinden hazırlanır. Motor yayın şeması, sabit zaman, dil, bağlantı bağlamı ve ilk değerleri alır. Bağlantının kilitlediği alanlar arayüzde salt okunurdur.

İlk görünür sayfa veya tek sayfa formunun görünür alanları doldurma modunda açılır. Katkı veya motor hazırlığı başarısız olursa anlaşılır hata ve tekrar açma eylemi gösterilir.

## Sonuçlar

Doldurma arayüzü aynı alan tiplerini ve hesaplamayı kullanır. Yayın sahası yönetim editörü yüklemeden çalışır.
