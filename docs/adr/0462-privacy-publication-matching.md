# ADR 0462 — Kişisel veri sahibini özgün yayında eşleştir

Durum: Kabul edildi

## Bağlam

Form alanları yayınlar arasında yeniden adlandırılabilir veya tür değiştirebilir. Veri sahibi araması yalnız saklanan yanıtı ve o yanıtın yayınını esas alır.

## Karar

Etkin kuruluşun açık talebi ve SecretStore adresi aynı tenant işleminde okunur. Talep özeti, açılan adresin tenant kapsamlı HMAC değeriyle karşılaştırılır. Form sürümleri ve yanıt kimlikleri tek `REPEATABLE READ` anlık görüntüsünde küçük partilerle taranır.

E-posta `respondent_email` veya özgün yayın şemasındaki `core-fields/email` yolu ile tam eşleşir. Tekrar dizileri JSONB yoluyla açılır. Parametreli yollar yayın şemasından üretilir. Eşleşen yanıt bir kez verilir. Saklanan eski ve gizlenmiş yanıtlar taranır. Anonimleştirilmiş kayıtlar kapsam dışıdır.

## Sonuçlar

Taramada yalnız tenant satırları, doğrulanmış yayın yolları ve normalleştirilmiş adres kullanılır. Çıktı yazıcısı partileri sırayla alır. Eşleştirme işlemi salt okunur çalışır.
