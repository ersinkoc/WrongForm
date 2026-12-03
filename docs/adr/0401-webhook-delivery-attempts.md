# ADR 0401 — Webhook teslim denemeleri

Durum: Kabul edildi

## Bağlam

Webhook planı, dış servisin yanıtından bağımsız şekilde kaydedilir. Retry süresinin, gerçekleşen sonucun ve bağlantıdaki yetkinin yeniden doğrulanması gerekir.

## Karar

Worker süresi gelen kayıtları pg-boss'a ait işlemde kuyruğa alır. İş yalnız tenant, teslim ve deneme kimliğini taşır. Kuyruk damgası iki dakika sonra tekrar dağıtıma izin verir. Aynı deneme numarasını işleyen worker'lar teslim satırıyla seri hale gelir. Endpoint etkinliği, form kapsamı ve hedef URL özeti gönderimden hemen önce doğrulanır. Eşleşme kaybolursa teslim iptal edilir.

İlk denemede `webhook.beforeDeliver` takımı olayın izinli veri alanlarını çıkartabilir. Olay zarfı ve kalan veri değerleri sabit kalır. Gövde sonraki denemeler için saklanır. Ağ çağrısı on saniye ile sınırlıdır. Yanıt durumu, süre ve hata türü ayrı denemeye yazılır. Onuncu hatada teslim `dead` olur. Önceki denemeler `06 §6.2` gecikmelerini kullanır.

## Sonuçlar

İptal ve commit öncesi altyapı kaybında deneme yeniden çalışabilir. Alıcı, imzalanmış olay kimliğine göre tekilleştirir. Gizli anahtar ve yanıt gövdesi geçmişe girmez.
