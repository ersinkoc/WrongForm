# ADR 0661 — Yanıt analizi gizlilik korumasını zorunlu tut

Durum: Kabul edildi

## Bağlam

Formun yeni yanıt analizi özellikleri kaydedilmiş yanıtları veya gönderilen belge görüntülerini işler. Eski kuruluş ayarı kapalı ya da eksik olabilir.

## Karar

Yanıt analizinin sunucu çağrı kapsamı korumayı zorunlu işaretler. Üretim geçidi bu çağrılarda kuruluşun engelleme kipini korur. Kayıtlı kip kapalı ya da eksikse maskeleme uygular. Görüntü için maskeleme mevcut katalog denetimiyle yerel model gerektirir.

## Sonuçlar

Etkin koruyucu olmadığında analiz başarısız olur. Aynı işaret birincil ve yedek deneme için geçerlidir. Eski sağlama ve toplama yolları mevcut kuruluş ayarını kullanır.
