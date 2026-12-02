# ADR 0327 — Aynı doldurma oturumunda dil değiştir

Durum: Kabul edildi

## Bağlam

Yayında birden çok dil bulunabilir. Dolduran, yanıtlarını yazmaya başladıktan sonra da dili seçebilir.

## Karar

`PATCH /api/public/v1/sessions/:id/locale`, mevcut bearer kanıtıyla oturumun kilitli yayınındaki dillerden birini seçer. Eşleşme büyük küçük harften bağımsızdır ve saklanan etiket yayındaki biçimini korur. Satır kilidi altında dil güncellenir. Yanıt o dildeki standart bootstrap'ı döndürür; yayın, başlangıç zamanı ve taslak kaydı korunur.

Birden çok yayın dili varsa sayfanın başında tek bir dil seçici gösterilir. İstemci aynı motor girdilerini yeni dilde değerlendirir. Sunucu yanıtı geldiği andaki girişler ve erişilebilen adım korunur. Başarısız seçim mevcut arayüzü korur ve tekrar denenebilir.

HTML belge kökü ve Radix sağlayıcısı seçilen dilin yazı yönünü taşır. Dil değişikliği daha sonra gönderilen devam iletilerine ve açılan taslaklara da yansır.

## Sonuçlar

Dil değişikliği aynı yayın ve oturumla ilerler. Formun yazarı tarafından çevrilmemiş metinlerde mevcut varsayılan dil kuralı uygulanır.
