# ADR 0865 — Kuruluş HTTP erişiminde ağ kısıtı

Durum: Kabul edildi

## Bağlam

Kimliği doğrulanmış kullanıcı ve API anahtarı, ağ kısıtı olan kuruluşun yönetim uçlarına yalnız yetkili ağdan girebilmelidir.

## Karar

Kuruluş kapsamı belirlendikten sonra güvenilir istemci adresini güncel CIDR listesine karşı denetle. Başlık içeriği yalnız yapılandırılmış vekilden geldiğinde kullanılır. Boş liste mevcut erişim davranışını korur. Kısıt varsa bilinmeyen adres reddedilir. Kuruluş seçimi aynı denetimi üyelik işleminin içinde uygular. Hata, tarayıcıya izin verilen ağları açıklamaz.

## Sonuçlar

Herkese açık form ve genel hesap erişimi sürdürülebilir. Kuruluşa özel sağlayıcı girişi ve gerçek zamanlı bağlantı kendi geçişlerinde denetlenir.
