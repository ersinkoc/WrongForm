# ADR 0393 — Genel HTTPS webhook taşıması

Durum: Kabul edildi

## Bağlam

Webhook göndericisinin izin verilen hedefi tenant seçer. Eklenti manifestindeki statik ağ alan adları kurulumda değişen hedefleri kapsamaz.

## Karar

Çekirdek, yalnız kurulumda `webhooks:deliver` izni onaylı `trust: core` webhook eklentisine özel taşıma cephesi verir. Cephe tenant bağlamı ister, HTTPS adresini ve gönderim zarfını doğrular. URL kimlik bilgisi ve fragment içeremez.

Taşıma sıkı `safeFetch` denetimini, DNS sonucu ve IP sabitlemesini kullanır. İstek bir JSON POST'tur. Yönlendirme izlenmez. Yanıt gövdesi tutulmaz. Sonuç HTTP durum kodunu ve geçen süreyi taşır.

## Sonuçlar

Webhook teslimi, diğer eklentilerin ağ izinlerini değiştirmeden dinamik genel hedeflere ulaşabilir. Endpoint anahtarı ve olay verisi günlük alanlarına girmez.
