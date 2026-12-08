# ADR 0801 — Dış denetim hedefi

Durum: Önerildi

## Bağlam

Kurulumlar denetim zincirini kendi operasyon ekranında doğrulayabilir ve JSONL dosyasını yerelde işleyebilir. Dış SIEM teslimi kuruluş kapsamına tabi denetim verisini kurulumun dışına taşır.

## Karar

Kurulum sahibi yerel denetim ve JSONL ile devam etmeyi veya kurulum yöneticisinin açıkça yapılandırdığı bir HTTPS ya da TLS syslog hedefine redaksiyonlu akışa izin vermeyi seçer.

## Sonuçlar

Onay ve yapılandırma, dış denetim hedefini etkinleştirmek için önkoşuldur. Yerel denetim, gece kontrolü ve JSONL doğrulaması çalışır.
