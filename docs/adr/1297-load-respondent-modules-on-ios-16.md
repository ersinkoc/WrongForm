# ADR 1297 — iOS 16 katılımcı modüllerini yükle

Durum: Önerildi

## Bağlam

Gerçek iOS 16.0 Safari oturumu yayımlanmış formun ilk alanını bulamadı. Safari, [16.4 sürümünde](https://developer.apple.com/documentation/safari-release-notes/safari-16_4-release-notes) import map desteği kazandı. Üretim grafiği yerelde map olmadan `@wrongform/ui` modülünü çözemedi. Vite 8'in varsayılan hedefi de iOS 16.4.

## Karar

Katılımcı uygulamasını iOS 16.0 hedefiyle derle. Yerel import map desteği bulunmadığında, sürümü sabitlenmiş MIT lisanslı `es-module-shims` paketinin JS/CSP dağıtımını kurulumun kendi adresinden yükle. Tarayıcı desteği olan belge yerel modül yolunu kullanır. Eklenti seçimi kilitli yayın sürümüne göre yapılmaya devam eder.

Uyumluluk yolu belgenin mevcut CSP nonce'unu ve aynı kökeni kullanır. Uygulama parçalarının SHA-256 değerleri doğrulanmış ortak modüller ve eklenti değerleriyle birlikte yükleyiciye verilir. Yükleyici tanımlanmamış bütünlüğü reddeder.

## Sonuçlar

İzole Chromium ve WebKit provalarında gerçek üretim modülleri, yerel import map kullanılmadan mevcut `script-src` altında açıldı. Eksik bütünlük kaydı ve değiştirilmiş modül her iki tarayıcıda yürütmeyi engelledi. Eklenti akışı, modern tarayıcının yerel yolu, performans bütçesi ve gerçek iOS 16.0 katılımcı senaryosu paketlenmiş kurulumda doğrulanır.
