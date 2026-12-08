# ADR 0843 — SAML oturumunu kuruluş ve sağlayıcı sürümüne bağla

Durum: Kabul edildi

## Bağlam

Kuruluşun kimlik sağlayıcısı yalnız kendi kuruluşu için yetkilidir. Hesap, başka kuruluş üyeliklerine ve platform oturumuna da sahip olabilir.

## Karar

SAML oturumu kuruluşu ve etkin sağlayıcı sürümünü kaydeder. Her kullanım etkin hesap, kuruluş, rol, üyelik ve aynı sağlayıcı sürümünü arar. Oturum farklı kuruluşa geçemez. Kuruluşa bağlı oturum genel hesap faktörlerini değiştiremez. Mevcut TOTP zorunluluğu korunur.

## Sonuçlar

Sağlayıcının devre dışı bırakılması veya ayar sürümünün değişmesi daha önce verdiği oturumların erişimini sonlandırır. Parola, geçiş anahtarı ve OIDC oturumları mevcut kurallarla çalışır.
