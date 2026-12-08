# ADR 0889 — Kuruluş iş hesabı politikası ekranı

Durum: Kabul edildi

## Bağlam

SSO kuralı API üzerinden güvenli biçimde yönetilebiliyor. Yöneticinin sağlayıcı ve alan önkoşullarını kayıt öncesi görmesi gerekiyor.

## Karar

Genel ayarlar mevcut iş hesabı zorunluluğunu, eksik önkoşulları ve açık kayıt denetimini gösterir. Yönetici değiştirdiği ayarı güncel revizyonla kaydeder. Yerel oturumla etkinleştirme reddedilirse kuruluş kodu ve ayarlara dönüş hedefiyle iş hesabı girişi sunulur.

## Sonuçlar

Yönetici kuralı aynı sayfada etkinleştirir veya kaldırır. Ayar ve taslak başka kuruluşta gösterilmez.
