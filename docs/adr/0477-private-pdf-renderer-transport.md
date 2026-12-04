# ADR 0477 — Belge işçisinin özel PDF hizmetine erişimi

Durum: Önerildi

## Bağlam

Belge işçisi HTML, özel varlıklar ve gerektiğinde PDF baytlarını ayrı renderer hizmetine iletir. Bağlantının hedefi kurulum yapılandırmasına aittir.

## Karar

Onay verilirse kurulum yöneticisi tek bir özel renderer adresi ve gizli anahtarı tanımlar. Çekirdek, yalnız birinci parti `pdf-chromium` eklentisine bu hedefin `/pdf` ve `/rasterize` uçları için ayrı taşıma sunar. Taşıma hedefi başlangıçta sabitlenir. Yönlendirme reddedilir. Eklentiye yapılandırma sırrı yerine işlem yetkisi verilir. İstemci girdileri ve kuruluş ayarları hedef seçemez.

## Sonuçlar

Özel ağ yetkisi insan onayı gerektirir. Sağlayıcı kaydı ve kuruluş etkinliği denetimleri taşıma kararından bağımsızdır.
