# ADR 0363 — Uzak katkıları yanıt rotasıyla çözümle

Durum: Kabul edildi

## Bağlam

Bir uzak doğrulamanın sonucu veya seçenek kaynağından gelen liste, motorun sonraki alanlarını ve sayfa rotasını değiştirebilir. Çağrıların kapsamı güncel hesaplanmış rotaya bağlıdır.

## Karar

Gönderim motoru, rotadaki ilk dolu, görünür ve etkin alanın bekleyen isteğini üretir. Aynı alan için seçenek kaynağı uzak doğrulamadan önce çözülür. Her sonuçtan sonra rota ve istek eşleşmesi yeniden hesaplanır. Dinamik seçeneklerde normal motor davranışı korunur. İstek seçimi tarayıcı paketinden ayrı gönderim girişinde yayımlanır.

Sunucu yayımlanmış katkıları mevcut parametre, yanıt ve süre sınırlarıyla çalıştırır. Tüm çözümleme 15 saniye ve 128 katkı adımıyla sınırlıdır. Tamamlanmış doğrulayıcı sonucu tenant, oturum, yayın, dil, kural ve çözülmüş parametreler eşleştiğinde sunucu belleğinde en fazla 10 dakika yeniden kullanılabilir. Tarayıcı cevabıyla bu önbellek doldurulamaz. Dataset verisi P3-T16'daki tenant erişim sınırında eklenir.

## Sonuçlar

Güncel rotadan düşen alanın sonraki isteği çalıştırılmaz. Hatalar, güncel alan yoluna veya katkı hizmetinin geçici olarak kullanılamadığı yanıta bağlanabilir.
