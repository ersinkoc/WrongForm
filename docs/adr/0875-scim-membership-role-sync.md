# ADR 0875 — Dizin gruplarından üyelik rolü atama

Durum: Kabul edildi

## Bağlam

Dizin grup eşlemesi saklanıyor. Grup üyeliği değişince kuruluşun yerel rolü de güncellenmeli.

## Karar

SCIM, yalnız rolü dizine ait etkin üyelikleri yönetir. İlk etkin grup geçerli bir yerel rol belirler, diğer durumda sistem görüntüleyici uygulanır. Grup, hesap durumu ve eşleme değişiklikleri rolü kendi işleminde günceller. Normal üye yönetiminde farklı rol seçimi sahipliği yöneticiye geçirir. Sağlayıcıyla giriş SCIM kaydı açıkken bu sahipliği değiştirmez. İdari izinler otomatik atamaya açılamaz.

## Sonuçlar

Rol değişince mevcut oturumlar güncel izinleri kullanır. Eski özel atamalar korunur. Çalışma alanı izinleri ayrı sahiplikle yönetilecek.
