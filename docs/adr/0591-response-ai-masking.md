# ADR 0591 — Yapılandırılmış yanıt AI maskelemesi

Durum: Kabul edildi

## Bağlam

Yanıtların hassas alanları ve PII bildiren alan tipleri, model istemi hazırlanırken sunucudan belirlenebilir. Düz metin taraması tek başına alan kapsamını koruyamaz.

## Karar

Sunucu yapılandırılmış yanıtta hassas değerlerin yollarını verir. Koruyucu bu değerleri ve aynı metnin yük içindeki yinelenen görünümlerini işaretler. Yükte zaten bulunan işaretler tekrar oluşturulmaz. Boş değerler olduğu gibi kalır.

Geri eşleme yalnız bu istek için üretilen işaretleri işler. Tam yer tutucu özgün JSON türünü geri alır. Eşleme model isteğine veya kalıcı depoya eklenmez.

## Sonuçlar

İç içe alanlar ve tekrarlar aynı maskeleme kurallarını kullanır. Sonraki sunucu bağlamı model sınırında maskeleme uygulayabilir.
