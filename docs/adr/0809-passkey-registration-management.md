# ADR 0809 — Hesap ayarlarından geçiş anahtarı kaydı

Durum: Kabul edildi

## Bağlam

Bir hesap sahibi birden fazla doğrulayıcı kaydedebilmeli ve kayıp cihazın anahtarını iptal edebilmelidir.

## Karar

Kurulum, kanonik HTTPS veya geliştirmede localhost origin'inde kayıt açar. Başlangıç ve onay güncel yönetim oturumu, CSRF, aynı origin ve hesap kotası ister. Kayıt için girişin veya ikinci faktör doğrulamasının son on dakika içinde gerçekleşmiş olması gerekir. Sunucu tarayıcı doğrulamasını yayımlanan WebAuthn eklentisinden alır ve doğrulama kanıtı ile anahtarı aynı işlemde işler.

Hesap sahibi kendi anahtar listesini görür ve kendisine ait bir kaydı iptal edebilir. İptal kayıt satırını ve denetim geçmişini saklar.

## Sonuçlar

Hesap güvenliği arayüzü anahtar kaydını ve iptalini yönetir. Giriş ve ikinci faktör kullanımı kendi işlerinde tamamlanır.
