# ADR 1185 — Recover a local password with existing factors

Durum: Önerildi

## Bağlam

Mevcut parola değişikliği eski parolayı gerektiriyor. Önceden etkinleştirilen alternatif yöntemler oturum açtırıyor ancak unutulan yerel parolayı yenilemiyor.

## Karar

Mevcut parolası olan etkin hesap, yalnız önceden kayıtlı geçiş anahtarıyla yeni kullanıcı doğrulaması veya hazır e-posta sağlayıcısının ayrı kurtarma kanıtıyla başlayabilir. İşlem başlarken ve parola yazılmadan hemen önce yürürlükteki MFA kuralları doğrulanır. Gereken ek faktör kanıtı aynı işleme bağlıdır. Geçiş anahtarı iki faktör yerine kullanılamaz. Kuruluşun MFA şartı karşılanamıyorsa kurtarma kapalı kalır.

Kurtarma istekleri hesap durumundan bağımsız genel yanıt verir ve IP ile hesap başına sınırlandırılır. Kanıt kısa ömürlü, tek kullanımlık, tarayıcıya ve kurtarma amacına bağlıdır. Yönetim oturumu vermez. Parola yazımı mevcut en güçlü uzunluk politikasını uygular ve kanıtın tüketimi, eski uygulama oturumlarının iptali ve sır içermeyen denetim kaydıyla aynı işlemi kullanır. Sonrasında normal giriş ve kuruluş SSO kuralları uygulanır.

## Sonuçlar

Mevcut SMTP veya geçiş anahtarı üzerinden kurtarma mümkün olur. Tüm gereken faktörlerin kaybedilmesi ayrı kimlik doğrulama tasarımı gerektirir. Eski parolasız değiştirme yolu güvenlik modeli onayına tabidir.
