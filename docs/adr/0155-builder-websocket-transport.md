# 0155 — Tarayıcıda canlı taslak taşıması

Durum: Kabul edildi

## Bağlam

Store, HTTP ve WebSocket üzerinden aynı revizyon ve makbuz biçimini kullanır. WebSocket bağlantısı tarayıcı ağı, proxy veya sunucu nedeniyle kesilebilir.

## Karar

- Taşıma aynı origin'deki `/api/v1/realtime` yoluna açılır. Başarılı `join` için store'un en son bildirdiği revizyon kullanılır. Araya giren ops mesajları kesintisiz bir aralık olarak okunur. Bellek penceresi 1 MiB'yi aşmaz.
- Canlı kanal kurulana kadar istekler mevcut HTTP taşımasına, değişiklik takibi beş saniyelik polling'e gider. Beklenen geçmiş soket belleğinde yoksa istek HTTP'den tamamlanır.
- Uygulama her 25 saniyede ping gönderir. Yanıt alınmadığında soket kapatılır. Yeniden bağlanma 1 saniyeden başlayıp 10 saniyeye kadar geri çekilir. Canlı kanalın `resync` mesajı mevcut snapshot ve yerel düzenleme kurtarmasını kullanır.
- İlk parça canlı geçmişi sağlar. İşlem gönderimi ve presence istemci arayüzü P2-T05d'nin kalan işinde aynı taşıma üzerinden tamamlanır.

## Sonuçlar

Store mevcut taşıma arayüzünü korur. WebSocket kullanılamadığında yerel düzenleme kuyruğu HTTP üzerinden senkronize olur.
