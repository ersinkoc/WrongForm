# ADR 0822 — OIDC üyeliğini ve izinlerini eşle

Durum: Kabul edildi

## Bağlam

Doğrulanmış OIDC hesabı kuruluş kaynaklarına erişmek için yerel üyelik gerektirir. Sağlayıcı grup eşlemesinin verdiği çalışma alanı izinleri yöneticilerin elle verdiği izinlerle birlikte bulunabilir.

## Karar

Aynı veritabanı işleminde ilk üyeliği plan kotası ve etkin yerel rolle kaydet. Bekleyen daveti ve kaldırılmış üyeliği OIDC ile etkinleştirme. `syncOnLogin` açıkken etkin üyeliğin rolünü ve OIDC kaynaklı kullanıcı izinlerini güncelle. Üyelik yönetiminin son etkin sahip denetimini ve olaylarını yeniden kullan. Yalnız OIDC kaynaklı değişen çalışma alanı izinleri yenilensin veya iptal edilsin.

## Sonuçlar

Eşleşmeyen, arşivli veya başka kuruluşa ait rol ve çalışma alanları girişte yetki üretmez. Yeniden girişte aynı eşleme yeni satır veya olay üretmez. Bir workspace yöneticisinin ayrıca verdiği erişim OIDC eşlemesinden bağımsızdır.
