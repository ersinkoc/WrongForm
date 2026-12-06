# ADR 0567 — Teşekkür PDF’sinin oturuma özel indirilmesi

Durum: Kabul edildi

## Bağlam

Formu dolduran kişi, kabul edilen yanıtının PDF’sinin ne zaman hazır olduğunu görüp indirebilmeli.

## Karar

Yanıt onayı `receiptPdf: true` değerini yalnız belge işiyle birlikte kaydedildiğinde taşır. Durum ve indirme uçları gönderimi yapan oturumun güncel Bearer belirtecini, kuruluşunu ve erişim alanını doğrular. Hazır belge, özel anahtar alanıyla bir saatlik imza alır. İndirmede oturum ve imza birlikte doğrulanır. İmza yalnız kayıtlı PDF dosyasının ek olarak indirilmesine izin verir.

## Sonuçlar

İstemci hazırlanıyor, hazır ve başarısız durumlarını ayırabilir. Yanıtın silinmesi, anonimleştirilmesi, belgenin iptali veya oturumun bitmesi, hazır bağlantının erişimini sonlandırır.
