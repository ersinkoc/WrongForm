# ADR 0877 — Dizin çalışma alanı izinleri

Durum: Kabul edildi

## Bağlam

Dizin rol eşlemesi çalışma alanına özel izinler de taşıyabilir. Yerel ve sağlayıcı tarafından verilen mevcut izinler ayrı yönetilir.

## Karar

SCIM, yalnız ilk geçerli kuralın etkin çalışma alanı izinlerini ekler. Ayrı kaynak işaretli izinler kuruluş, çalışma alanı ve kullanıcı kapsamında yazılır. Eşitleme, kaldırma ve yerel role geçiş bu kaynaktaki izinleri kapatır. Doğrudan grant uçları dizin izinlerini değiştirmez.

## Sonuçlar

Yetki çözümlemesi mevcut çalışma alanı hiyerarşisini ve izin birleşimini kullanır. Eşlemesi kaldırılan kullanıcının yerel izinleri korunur.
