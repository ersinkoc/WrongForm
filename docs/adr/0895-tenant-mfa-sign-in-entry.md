# ADR 0895 — Kuruluş doğrulaması için yeniden giriş bağlantısı

Durum: Kabul edildi

## Bağlam

Kullanıcının genel oturumu geçerli olabilirken seçilen kuruluş izinli bir doğrulama yöntemi isteyebilir.

## Karar

Kuruluş seçimi MFA gerektiğini bildirirse yönetim arayüzü aynı kuruluş ve dönüş yoluna bağlı bir giriş bağlantısı gösterir. Kullanıcı yeni giriş başlatabilir veya genel hesap güvenliğinden doğrulama yöntemlerini yönetebilir. Hedef yerel yönetim yoluyla sınırlandırılır.

## Sonuçlar

Kullanıcı çıkış yapmadan mevcut yöntemleri görebilir. Kuruluşun MFA ve SSO kontrolleri erişim sırasında sunucuda uygulanır.
