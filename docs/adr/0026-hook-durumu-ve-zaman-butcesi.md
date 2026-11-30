# 0026 — Hook durumu ve zaman bütçesi

Durum: Kabul edildi

## Bağlam

Bir hook girdisi işlem bağlamını ve değiştirilebilen sonucu birlikte taşır. Bir eklenti hatası veya veto farklı davranış gerektirir.

## Karar

SDK hook girişlerini ve çıkışlarını tek tip haritasında tanımlar. Kernel bu tipleri `import type` ile alır. Pipeline yalnız katalogdaki çıkışları sıradaki girdiye uygular ve yeni doğrulama sorunlarını ekler. Veto her hata politikasında zinciri durdurur. Zaman aşımı sinyali işbirlikçi iptal sağlar. Senkron çalışan kodun bütçesi kontrol geri döndüğünde denetlenir.

## Sonuçlar

Sabit işlem bağlamı sıradaki handler'a aktarılır. Log girdi veya hata metni içermez. Tenant'sız işlemlerde yalnız izinli çekirdek hook'ları çağrılır.

`@oxog/log` 1.0.1 npm arşivinde `exports.types` ile bildirilen deklarasyonlar bulunmuyor. Tip dosyalarının pakete eklenmesi gerekiyor. Pipeline, sunucu başlangıcının sağlayacağı tipli log arayüzünü kullanır.
