# ADR 1311 — Serve local password recovery proofs

Durum: Kabul edildi

## Bağlam

ADR 1185 ve ADR 1310, kurtarma kanıtının mevcut doğrulama sağlayıcılarına bağlanmasını tanımlar.

## Karar

Kurulum kökenindeki JSON uçları IP, başlangıçta hesap adresi ve bitirişte tarayıcı başına sınır uygular. Tarayıcı anahtarı beş dakikalık `Secure`, `HttpOnly`, `SameSite=Strict` ve `__Host-` çerezindedir. Hazır e-posta sağlayıcısı, uygun hesaba özel kurtarma bağlantısı gönderir. Sır yalnız bağlantının istemci parçasındadır. E-posta isteğinin genel yanıtı teslimatı beklemez.

Geçiş anahtarı seçenekleri hesap durumundan bağımsız, keşfedilebilir kimlik bilgisi ister. Doğrulama yalnız kurtarma başlarken kayıtlı, halen etkin ve hedef hesaba ait anahtarla yapılır. Ek geçiş anahtarı denetimi ayrı bir WebAuthn sorgusu kullanır. TOTP canlı uygulama kodunu doğrular ve tekrar sayacını parola işlemiyle aynı işlemde günceller.

## Sonuçlar

Kurtarma uçları oturum çerezi üretmez. Başarıdan sonra kullanıcı normal giriş ekranından devam eder.
