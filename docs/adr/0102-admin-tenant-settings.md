# 0102 — Tenant yönetim ekranlarında kapsam ve revizyon

Durum: Kabul edildi

## Bağlam

Aynı tarayıcıdaki sekmeler oturum cookie'sini paylaşır. Bir sekmede tenant seçimi değişirken diğerinde önceki tenant'a ait ayar formu açık kalabilir.

## Karar

Ekranın doğrulanmış tenant kimliğini `X-WF-Tenant` ile tenant isteklerine bağla. HTTP adaptörü bu beklentiyi doğrulanmış oturumla karşılaştırır. Düzenleme ve arşivleme, formu açan ayrıntı isteğinin ETag değerini kullanır. Çakışmada kullanıcı güncel kaydı yeniden açar. Aynı form girdisiyle oluşturma tekrarında aynı idempotency anahtarı kullanılır.

## Sonuçlar

Sekme veya sürüm yarışı yanlış tenant'ta yazıma yol açmaz. API anahtarının ham değeri sonuç görünümünün belleğinde kalır. Sunucu izin, yetki devri ve referans kısıtlarının otoritesidir.
