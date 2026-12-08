# ADR 0864 — SCIM kullanıcı protokolünü SDK ile bağla

Durum: Kabul edildi

## Bağlam

Çekirdek yönetim servisi kuruluş kapsamını bilir. SCIM mesaj biçimi ve doğrulama kuralları eklentide kalmalıdır.

## Karar

SCIM sağlayıcısına tipli kullanıcı protokolü ekle. Kullanıcı oluşturma, PATCH ve liste girdileri doğrulanmış model veya yapılandırılmış hata verir. Kurulumun sunduğu kayıt ve sayfalar SCIM kaynak şemaları, konum ve zaman alanlarıyla oluşturulur. Ağ, veritabanı ve kimlik bilgisi eklentiye verilmez.

## Sonuçlar

Yönetim durumu ile SCIM protokolü ayrı kalır. Kuruluş dışı kayıtlar yalnız sunucunun yetkili sorgusuyla alınabilir.
