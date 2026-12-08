# ADR 0871 — Dizin gruplarının kuruluş rolü eşlemesi

Durum: Kabul edildi

## Bağlam

Dizin grubu yeniden adlandırılabilir. Rol atamasını yöneten kuruluş, sabit grup kimliği ve mevcut yerel yetkiyi seçmelidir.

## Karar

Kuruluş başına sıralı grup eşlemelerini ve revizyonu sakla. RoleMapping kurallarının ilk eşleşme ve çalışma alanı izinleri sözleşmesini kullan. Kuralın grup kimliği etkin ve aynı kuruluşta olmalıdır. Kurulumda sahiplik, kuruluş güvenliği, üye, rol ve anahtar yönetimi dizin grubuna devredilemez. Diğer rol ve izinler yazan yönetici tarafından devredilebilir olmalıdır.

## Sonuçlar

Grup adı değişince kural aynı gruba bağlı kalır. Dizin eşlemesi, yetkili yöneticiye ayrılan kuruluş kontrolünü vermez.
