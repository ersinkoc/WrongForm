# 0140 — İstemci taslağı ve düzenleme kuyruğu

Durum: Kabul edildi

## Bağlam

Kullanıcı bağlantı kesildiğinde formu düzenleyebilir. Sunucu işlemi kaydetmiş olsa da istemci yanıtı alamayabilir.

## Karar

- Store onaylanmış şemayı ve revizyonu tutar. Görünen şema, atomik yerel uygulama ve ortak `rebase` fonksiyonundan üretilir.
- Uçuşta tek işlem bulunur. Sunucu sonucu belirsizse aynı zarf ve taban revizyonu yeniden gönderilir. Sunucunun sıralı geçmişi onaylanmadan kuyruk ilerlemez.
- Bağlantı değiştiğinde önceki transport iptal edilir. Sonradan gelen yanıt yeni bağlantının snapshot'ını değiştiremez.
- Boşlukta veya resync isteğinde kuyruk elde tutulur. İşlem reddi gerekçesi olay olarak iletilir. Seçim, görünen şemadaki kimlikleri izler.

## Sonuçlar

Store, HTTP ve WebSocket adaptörlerinden bağımsız çalışır. İstemci yeniden gönderim ve kesintisiz geçmişle sunucu şemasına ulaşır.
