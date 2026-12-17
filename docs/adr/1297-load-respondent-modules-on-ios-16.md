# ADR 1297 — iOS 16 katılımcı modüllerini yükle

Durum: Kabul edildi

## Bağlam

Gerçek iOS 16.0 Safari oturumu yayımlanmış formun ilk alanını bulamadı. Safari, [16.4 sürümünde](https://developer.apple.com/documentation/safari-release-notes/safari-16_4-release-notes) import map desteği kazandı. Üretim grafiği yerelde map olmadan `@wrongform/ui` modülünü çözemedi. Vite 8'in varsayılan hedefi de iOS 16.4.

## Karar

Yerel import map desteği bulunmadığında, MIT lisanslı `es-module-shims` 1.10.0 paketinin JS/CSP dağıtımını kurulumun kendi adresinden yükle. Bu sürüm, tüm runtime JavaScript dosyalarıyla birlikte 120.000 bayt gzip sınırını karşılar. Katılımcı paketi lisans metnini içerir. Tarayıcı desteği olan belge yerel modül yolunu kullanır. Eklenti seçimi kilitli yayın sürümüne göre yapılmaya devam eder. Üretim derleme hedefi ADR 1298'de tanımlanır.

Uyumluluk yolu belgenin mevcut CSP nonce'unu ve aynı kökeni kullanır. Uygulama parçalarının SHA-256 değerleri doğrulanmış ortak modüller ve eklenti değerleriyle birlikte yükleyiciye verilir. Yükleyici tanımlanmamış bütünlüğü reddeder.

Uyumluluk dosyası yüklendiğinde uygulama import map'i ve giriş modülünü doğrudan yükleyiciye verir. Chrome ve Safari mobil performans bütçesi korunur. Başlatma hatası yerelleştirilmiş yeniden yükleme eylemi gösterir. Bkz. [ADR 1418](1418-start-legacy-runtime-modules-explicitly.md).

## Sonuçlar

İzole Chromium ve WebKit provalarında gerçek üretim modülleri, yerel import map kullanılmadan mevcut `script-src` altında açıldı. Eksik bütünlük kaydı ve değiştirilmiş modül her iki tarayıcıda yürütmeyi engelledi. Eklenti akışı, modern tarayıcının yerel yolu, performans bütçesi ve gerçek iOS 16.0 katılımcı senaryosu paketlenmiş kurulumda doğrulanır.
