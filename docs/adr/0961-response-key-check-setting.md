# ADR 0961 — Kuruluş ayarlarında yanıt anahtarı sınaması

Durum: Kabul edildi

## Bağlam

Anahtar sınama işlemi kuruluşun etkin veri anahtarını açabildiğini denetler. Yönetici bu sonuca ayrı bir bakım aracı kullanmadan ulaşabilmelidir.

## Karar

Genel ayarlardaki Yanıt şifreleme kartı sınamayı kullanıcının isteğiyle çalıştırır. Sonuç etkin sürümü, henüz anahtar oluşturulmadığını veya etkin anahtara erişilemediğini gösterir. Yeni istek önceki sonucu kaldırır. Kuruluş değiştiğinde kart yeni kapsamla açılır.

## Sonuçlar

Sınama sonucu klavye ve ekran okuyucuyla ulaşılabilir. Kullanıcı kuruluş ayarlarından anahtarın durumunu görebilir.
