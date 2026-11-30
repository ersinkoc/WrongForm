# 0119 — İlk kurulumda SMTP ayarı

Durum: Kabul edildi

## Bağlam

P1-T24h, isteğe bağlı SMTP ayarını tarayıcıdan alır. API ve worker ayrı süreçlerde çalışabilir. Dağıtım dosyası salt okunur olabilir. SMTP URL'si kimlik bilgisi içerebilir.

## Karar

- Sağlayıcının vld şemasıyla doğrulanan URL ve göndericiyi, mevcut platform sır deposuna tek şifreli değer olarak yaz.
- Sırrı ilk yönetici, public URL ve kimlik denetim kaydıyla aynı transaction'a ekle. Kurulum anahtarı ve origin denetimi aynen uygulanır.
- Açık dağıtım ayarına öncelik ver. API kullanılabilirlik denetiminde ve işçi teslimde etkin ayarı çözer. İlk bağlantı e-posta tesliminde açılır.
- Genel kurulum yanıtına yalnız ayar girişinin kullanılabilirliğini ekle.

## Sonuçlar

API ve worker ilk kurulumdan hemen sonra ve yeniden başlatıldığında aynı ayarla çalışır. Eklenti, SMTP taşımasını SDK katkısı üzerinden sürdürür. Postgres'te mevcut sır politikası uygulanır.
