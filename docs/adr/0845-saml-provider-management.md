# ADR 0845 — SAML sağlayıcısını kuruluş yöneticisi yapılandırsın

Durum: Kabul edildi

## Bağlam

Kuruluşun SAML bağlantısı kimlik sağlayıcısı, imza sertifikaları ve yerel rol eşleme kararları gerektirir.

## Karar

Yönetim oturumuyla kuruluş SAML sağlayıcıları listelenir, oluşturulur ve revizyonla güncellenir. Uygulama yalnız HTTPS giriş noktalarını ve geçerli X.509 imza sertifikalarını kabul eder. Yönetici yalnız kendi yetkisi kapsamındaki etkin rolleri ve çalışma alanı izinlerini verebilir. Yeni sağlayıcı devre dışı başlar. Uygulama SP kimliğini, ACS adresini ve metadata bağlantısını gösterir.

## Sonuçlar

Ayarlar aynı kuruluşta kalır. Etkin ayar değişikliği denetlenir ve eski sağlayıcı revizyonuyla açılmış oturumları geçersiz kılar. İmza sertifikaları gizli anahtar içermez.
