# 0039 — Eklenti işlerinin zamanlanması

Durum: Kabul edildi

## Bağlam

pg-boss cron kaydı kurulum kapsamındadır. Eklenti handler'ları etkin tenant kapsamına ihtiyaç duyar. Singleton anahtarı kuyrukta çakışmaya karşı tenant'ı içermelidir.

## Karar

Eklenti kuyruklarında `exclusive` politika kullan. Anahtarsız işler benzersiz anahtar alır. Cron tetikleyicisi UTC'de çalışır ve aktif tenant'lara tek transaction'da gönderir. Tenant işinin UUID'si cron işi ve tenant kimliğinden türetilir. Handler çalışmadan önce tenant etkinliği yeniden değerlendirilir.

## Sonuçlar

Yinelenen cron teslimi mevcut iş kimliklerini tekrar eklemez. Kurulum ve tenant kapsamı belirgindir. Yönetim işlemleri payload içeriğini kuyruk hata mesajına taşımaz.
