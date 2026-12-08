# ADR 0797 — Kuruluş denetim zincirini doğrula

Durum: Kabul edildi

## Bağlam

Kuruluşun denetim okurları kayıtların doğruluğunu mevcut yönetim ekranında kontrol edebilmelidir.

## Karar

- GET /api/v1/audit/verify etkin kuruluş ve audit:read yetkisi ister. İsteğe bağlı from ve to dahil sıra sınırlarıdır. Alt sınırın hemen öncesindeki saklı özet dilimin başlangıç bağlantısıdır.
- Sonuç yalnız kontrol edilen aralığı ve ilk sorunlu sıra numarasını verir. Yanıt önbelleğe alınmaz. Yönetim ekranı aktif kuruluşun tüm zincirini tek işlemle doğrular.
- Aralık dışında kalan satırlar ayrı doğrulama gerektirir. Arayüzdeki sonuç kuruluş seçimiyle birlikte yenilenir.

## Sonuçlar

Doğrulama denetim kaydını değiştirmez ve organizasyon kapsamındaki mevcut okuma yetkisini kullanır.
