# 0116 — Platform SMTP bildirim kanalı

Durum: Kabul edildi

## Bağlam

Kimlik sağlayıcısı ve davet işçisi bildirim cephesiyle çalışır. E-posta taşıması birinci parti eklentide kalır.

## Karar

Kernel kurulumun seçtiği kanala doğrulanmış alıcı ve ayar gönderir. Uygulama SMTP ayarıyla hazır çekirdek eklentisini seçer. Eklenti iki dilli düz metin şablonları ve Mailer bağlantısını yönetir.

## Sonuçlar

Kimlik ve davet akışları taşıma ayrıntılarını bilmez. SMTP hatası işçiye içerik ve bağlantı bilgisi olmadan döner. Entegrasyon testi göndericiyi TypeScript yapılandırmasından, SMTP adresini ortamdan yükler. Mailpit teslimi ve Chromium'da davet kabulü ile tek kullanımlık bağlantıdan giriş doğrulanır.
