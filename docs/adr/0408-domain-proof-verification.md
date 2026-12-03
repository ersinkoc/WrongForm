# ADR 0408 — Alan adı sahipliğinin doğrulanması

Durum: Kabul edildi

## Bağlam

Alan adı kaydı, TLS izninden önce kuruluşun DNS veya HTTP üzerinden güncel kanıtı yayımladığını doğrular.

## Karar

DNS yöntemi TXT parçalarını kayıt içinde birleştirir ve bir kaydın doğrulama değerini tam olarak karşılamasını ister. HTTP yöntemi kayıt hostname'ine 80 numaralı porttan, mevcut kamuya açık ve sabitlenmiş taşıma ile gider. Yönlendirme izlenmez. Yalnız 200 yanıtındaki kısa token metni kabul edilir.

Yetkili doğrulama isteği kuruluş kotasından bağımsız, tenant başına hız sınırına tabidir. Ağ çağrısı veritabanı işlemi dışında yapılır. Başarı, aynı etkin kayıt ve güncel revizyon yeniden denetlendikten sonra kaydedilir.

## Sonuçlar

TLS durumu ayrı kalır. Ağ yanıtı veya token, hata ayrıntısına ve olay yüküne girmez. Herhangi bir eski veya arşivli kanıt, kayıt değiştikten sonra doğrulamayı tamamlayamaz.
