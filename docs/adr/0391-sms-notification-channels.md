# ADR 0391 — SMS bildirim kanalları

Durum: Kabul edildi

## Bağlam

Faz 3, Twilio ve Netgsm üzerinden telefon doğrulama kodu ve hazırlanmış bildirim göndermeyi öngörüyor. Mevcut platform e-posta kanalı, giriş ve davet teslimlerinde kullanılıyor.

## Karar

Kurulum, onaylı çekirdek eklentilerinden bir SMS kanalı seçebilir. Bu seçim e-posta kanalından bağımsızdır. Kurulum ayarı yoksa SMS kapalıdır. Kanallar, doğrulama kodunu veya hazırlanmış kısa metni işler.

Twilio API anahtarıyla Messages API kullanılır. Netgsm v3, gönderim kapsamıyla alınan kısa ömürlü token, OTP ucu ve genel SMS ucu üzerinden çalışır. Netgsm OTP adresi Türkiye cep numarasıdır. Ağ çağrıları sabit ve onaylı sağlayıcı adreslerine SDK üzerinden yapılır.

Sağlayıcının kabul ettiği istek mesaj kimliği döndürür. Hata kaydı sağlayıcı ve hata sınıfı taşır. Gövde, kod, telefon ve kimlik bilgileri hata kaydına girmez. Gönderim hatasında tekrar gönderme kararı çağırana aittir.

## Sonuçlar

Kurulum operatörü sağlayıcı hesabını tanımladığında mevcut form doğrulama uçları SMS gönderebilir. Sağlayıcı sözleşmeleri yerel sahte HTTP sunucusuyla sınanır.

[Twilio Messages API](https://www.twilio.com/docs/messaging/api/message-resource) · [Netgsm SMS API](https://api-docs.netgsm.com.tr/sms/netgsm-sms-api/) · [Netgsm OTP](https://api-docs.netgsm.com.tr/sms/sending/send-otp/)
