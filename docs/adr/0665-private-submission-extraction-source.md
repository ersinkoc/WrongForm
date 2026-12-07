# ADR 0665 — Belge analizini yanıtın bağlı dosyasıyla sınırla

Durum: Kabul edildi

## Bağlam

Belge analizinin kaynağı yalnız yapılandırılmış alanın o yanıt revizyonundaki özel eki olabilir. Yanıt sahibine ait başka dosya veya eski revizyon kullanılamaz.

## Karar

Kaynak sorgusu kuruluş, çalışma alanı, form, yayın, yanıt ve revizyonu birlikte denetler. Dosya temiz, süresi geçmemiş ve doğrudan yanıtın sahibi olduğu bir kayıt olmalıdır. Alanın kayıtlı dosya başvurusu kimlik, ad, tür ve boyutla uyuşmalıdır. Özel depoda boyut ve SHA-256 doğrulanır.

## Sonuçlar

PDF mevcut sayfa sınırlarıyla hazırlanır. PNG, JPEG ve WebP mevcut durağan görüntü sınırından geçer. Ham dosya adresi ve iç depolama anahtarı model isteğine katılmaz.
