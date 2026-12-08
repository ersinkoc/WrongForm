# ADR 0930 — Yayımlanmış kuruluş doğrulayıcısının kilidi

Durum: Kabul edildi

## Bağlam

Formdaki kuruluş doğrulayıcısının tarayıcı ve sunucuda aynı değişmez sürümü kullanması gerekir. Mevcut yayınlar kuruluş fonksiyonlarını `script_lock` alanında saklar.

## Karar

Fonksiyon kilidi `tenant.<ad>`, alan doğrulayıcısı kilidi `tenant/<ad>` anahtarını kullanır. İki kayıt da betik kimliğini, sürümü ve kaynak özetini taşır. Kilit çözümleyici kaynak türünün anahtarla aynı olmasını ve kaynağın yayınla aynı kuruluşa ait olmasını doğrular. İlgili istemci ve sunucu yolları kilitli doğrulayıcıyı kullanmaya hazır olana kadar yeni doğrulayıcı kilidi yayımlama tarafından yazılmaz.

## Sonuçlar

Mevcut fonksiyon kilitleri okunur. Aynı adın fonksiyon ve doğrulayıcı sürümleri birbirinden ayrılır. Kaynağın türü, kuruluşu veya özeti uyuşmazsa çözümleme reddedilir.
