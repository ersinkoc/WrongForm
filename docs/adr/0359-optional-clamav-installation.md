# ADR 0359 — İsteğe bağlı ClamAV kurulumu

Durum: Kabul edildi

## Bağlam

Kurulumlar ayrı bir ClamAV daemon'u veya Compose içindeki özel profili kullanabilir.

## Karar

Kurulumda `antivirus.host` ve isteğe bağlı `antivirus.port` ayarları, etkin çekirdek ClamAV katkısını seçer. API yeni kabul edilen dosyayı taramaya ayırır. Worker aynı kurulum ayarlarıyla kalıcı taramaları işler. Daemon bağlantı hatasında karantina ve tekrar deneme kaydı korunur.

Compose `scan` profili özel ağda ClamAV 1.4.7 çalıştırır. FreshClam imzaları kalıcı volume'a günceller. Daemon, akış ve tarama sınırlarını açık yapılandırmadan alır. Dosya veya arşiv sınırı aşıldığında ClamAV bunu sonuçta bildirir. Bkz. [ClamAV Compose çalışma biçimi](https://docs.clamav.net/manual/Installing/Docker.html).

## Sonuçlar

Tarama kurulum tarafından açıkça etkinleştirilir. İmza güncellemeleri ve dosya işleme ayrı servis yaşam döngülerine sahiptir.
