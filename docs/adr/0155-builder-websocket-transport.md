# 0155 — Tarayıcıda canlı taslak taşıması

Durum: Kabul edildi

## Bağlam

Store, HTTP ve WebSocket üzerinden aynı revizyon ve makbuz biçimini kullanır. WebSocket bağlantısı tarayıcı ağı, proxy veya sunucu nedeniyle kesilebilir.

## Karar

- Taşıma aynı origin'deki `/api/v1/realtime` yoluna açılır. Başarılı `join` için store'un en son bildirdiği revizyon kullanılır. Araya giren ops mesajları kesintisiz bir aralık olarak okunur. Bellek penceresi 1 MiB'yi aşmaz.
- Canlı kanal kurulana kadar istekler mevcut HTTP taşımasına, değişiklik takibi beş saniyelik polling'e gider. Beklenen geçmiş soket belleğinde yoksa istek HTTP'den tamamlanır.
- Uygulama her 25 saniyede ping gönderir. Yanıt alınmadığında soket kapatılır. Yeniden bağlanma 1 saniyeden başlayıp 10 saniyeye kadar geri çekilir. Canlı kanalın `resync` mesajı mevcut snapshot ve yerel düzenleme kurtarmasını kullanır.
- Katılmış soket, aynı ortak taslak isteğini gönderir ve beş saniye makbuz bekler. Makbuz alınamadığında doğrudan HTTP'ye aynı kimlik ve gövde aktarılır. Açık `resync` reddi snapshot kurtarmasına gider. Bekleyen çağrının iptali HTTP tekrarını durdurur.
- `getPresence`, `subscribePresence` ve `setPresence`, görünümü store yaşam döngüsüyle paylaşır. Katılım ve güncellemeler listeyi yazar. Bağlantı kaybı listeyi boşaltır. 100 ms aralığında son yerel seçim ve görünüm yeniden gönderilir.

## Sonuçlar

Store mevcut taşıma arayüzünü korur. WebSocket kullanılamadığında yerel düzenleme kuyruğu HTTP üzerinden senkronize olur.
