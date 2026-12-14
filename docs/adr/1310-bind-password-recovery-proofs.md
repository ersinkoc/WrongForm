# ADR 1310 — Bind local password recovery proofs to the browser

Durum: Kabul edildi

## Bağlam

ADR 1185, kurtarma kanıtının yönetim oturumu vermeden kullanılmasını ve parola değişikliğiyle birlikte tüketilmesini ister.

## Karar

Kurulum kimlik veritabanı beş dakika geçerli ayrı kurtarma kayıtları tutar. Kayıt yalnız kanıt ve tarayıcı sırrı özetlerini, hesap durumunun özetini, kökeni ve yöntemi içerir. Hesap özeti güncel e-posta ile parola özetinden türetilir. Başka yoldan yapılan parola veya e-posta değişikliği bekleyen kanıtı geçersiz kılar. Bilinmeyen veya kullanılamayan hesabın iç yanıtı da aynı biçimde rastgele kanıt üretir.

Başlangıçta sağlayıcı ve önceden kayıtlı faktörler, sonuçta yalnız doğrulanmış faktörler mevcut hesap ve etkin kuruluş üyeliği politikalarıyla karşılaştırılır. Birincil geçiş anahtarı ek faktör sayılmaz. Son faktör doğrulaması hesap kilidi altında yapılır. Kanıt tüketimi, parola yazımı, oturum iptalleri ve denetim tek PostgreSQL işlemindedir. Sonuçta oturum verilmez. Denetim yalnız kimliği, yöntemi ve varsa iptal edilen oturum sayısını içerir.

## Sonuçlar

E-posta ve geçiş anahtarı aynı tüketim işlemini kullanır. Bu karar tek başına giriş ekranına bir kurtarma seçeneği eklemez.
