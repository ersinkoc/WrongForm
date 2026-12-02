# 0207 — WFX girişini Codeshine ile renklendir

Durum: Kabul edildi

## Bağlam

WFX girişi tarayıcı klavyesi, pano ve yardımcı teknolojiyle çalışıyor. Birleşik kurallarda işlev, bağlam, sabit ve işlem işaretleri görsel olarak ayrıştırılabilmelidir.

## Karar

- `@oxog/codeshine` WFX dil tanımını metin token'larına çevirir. Paket İfade görünümünde yüklenir. React parçalar kaynak metni doğrudan çizer.
- Gösterim katmanı textarea'nın ölçülerini ve kaydırma konumunu izler. Zorunlu renk kipi ile renklendirme yüklenirken metin denetimi doğal görünümünü kullanır.
- WFX doğrulamasını motorun parser ve analiz aşamaları yapar.

## Sonuçlar

Giriş ve imleç denetimi tarayıcıda kalır. İfade renkleri yönetim temasının metin ve vurgu değişkenlerini kullanır.
