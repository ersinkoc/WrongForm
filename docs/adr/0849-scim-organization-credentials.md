# ADR 0849 — SCIM hizmet belirtecini kuruluşa bağla

Durum: Kabul edildi

## Bağlam

Kimlik sağlayıcısı kullanıcı ve grup eşitlemesini bir yönetim tarayıcısı oturumundan bağımsız yürütür.

## Karar

Kuruluş yönetimi SCIM için ayrı bir sabit kapsamlı bearer belirteci üretir. Belirteç kuruluş kimliği ve rastgele kanıt taşır. Veritabanına yalnız özeti, adı, görünür ön eki, üreten kullanıcı ve yaşam döngüsü alanları yazılır. Asıl değer oluşturma yanıtında bir defa döner. SCIM doğrulaması etkin kuruluşu, iptal ve süre sınırını aynı kuruluş işleminde denetler.

## Sonuçlar

SCIM belirteci uygulamanın normal API anahtarı veya bir kullanıcı oturumu olarak kullanılamaz. Kuruluş dışına erişemez. İptal işlemi kaydı ve denetim geçmişini saklar.
