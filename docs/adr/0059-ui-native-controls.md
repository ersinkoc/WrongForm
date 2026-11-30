# 0059 — UI temel form kontrolleri

Durum: Kabul edildi

## Bağlam

Form ve yönetim arayüzleri temel HTML kontrollerinde erişilebilirlik, ref ve form entegrasyonu gerektirir.

## Karar

Button, Input ve Textarea yerel HTML öğeleri kullanır. Field, etiketi ve açıklama ile hata kimliklerini tek kontrolün render fonksiyonuyla ilişkilendirir. Bileşenler CSS Modules ve token'ları tüketir. Chromium testlerinde axe ve klavye etkileşimi çalıştırılır.

## Sonuçlar

Kontroller tarayıcının form ve klavye davranışını taşır. Radix bileşenlerinin tetikleyicileri aynı temel düğmeleri kullanabilir.
