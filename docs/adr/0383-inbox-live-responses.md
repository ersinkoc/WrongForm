# ADR 0383 — Canlı yeni yanıt göstergesi

Durum: Kabul edildi

## Bağlam

Bir yanıtı incelerken gelen yeni gönderimler görünür olmalıdır. Liste konumu, filtreler ve seçim kullanıcı yenileyene kadar korunmalıdır.

## Karar

Yanıt listesi okuma başlangıcındaki form sıra numarasını döndürür ve satırları bu noktaya kadar okur. Mevcut tenant kapsamlı WebSocket bağlantısı bir formun yanıtlarını izler. Her sayaç okuması güncel çalışma alanı yetkisini yeniden denetler. Başarılı gönderim aynı işlemde `wf_form` kanalına form kimliği ve yanıt sinyali yazar. Sinyal, birleşen veya kaçırılan bildirimler için veritabanındaki son sıra numarasını yeniden okutur.

Sayaç formun bütün yeni gönderimlerini belirtir. Filtre ve mevcut seçim yerinde kalır. Kullanıcı göstergeyi etkinleştirince liste aynı filtrelerle ilk sayfasından yenilenir.

## Sonuçlar

Yanıt bildirimi yalnız form kimliği ve sıra numarası taşır. Yeniden bağlanma ve düzenli ping, kaçırılan bildirimi tamamlar.
