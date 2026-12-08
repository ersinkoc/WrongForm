# ADR 0846 — Kuruluş girişinde SAML bağlantısını göster

Durum: Kabul edildi

## Bağlam

Kuruluş yöneticisi SAML bağlantısını ayarlayabilmeli ve üyeler aynı kuruluş giriş ekranından iş hesabını seçebilmelidir.

## Karar

Genel kuruluş ayarlarında SAML bağlantıları ayrı kartta düzenlenir. Yönetici SP kimliğini, ACS adresini ve metadata bağlantısını kopyalayabilir. Ortak giriş bileşeni kuruluş koduna göre etkin OIDC ve SAML bağlantılarını listeler. SAML hatası kuruluş girişinde okunabilir durum mesajı gösterir.

## Sonuçlar

Üyeler protokol adreslerini yazmadan mevcut hesap seçim ekranını kullanır. Sağlayıcı ayarları yalnız yetkili kuruluş yöneticilerine açılır.
