# ADR 0265 — İki dilli sistem şablonları ve galeri erişimi

- Durum: Kabul edildi
- Tarih: 2026-12-02

## Bağlam

Form oluşturma kayıtlı şablon kimliğini kabul ediyor. Şablonların keşfedilmesi ve sistem başlangıç verilerinin kurulması gerekiyor.

## Karar

On sistem şablonu iki dilli JSON verilerinden üretilir. HTTP süreci, migration sonrasında sabit kimlikli `tr` ve `en` satırlarını platform işlemi içinde ekler. Çakışan kimlikler olduğu gibi tutulur. Her satır iki dili de içerir. Varsayılan dil, seçilen satırın dilidir.

Liste ve ayrıntı `forms:read` yetkili tenant bağlamı ister. Liste oturum veya istek diline uygun sistem satırlarını ve aynı tenant'ın şablonlarını seçer. Ayrıntı mevcut şema biçiminde döner. Yeni form mevcut `templateId` yolunu kullanır.

## Sonuçlar

Temiz kurulum ve yükseltme aynı şablonları ekler. Tekrar başlatma var olan şablonları korur. Kayıtlı taslağın dili seçilen şablonla başlar. Galeri yalnız okunabilir tenant ve sistem kayıtlarını gösterir.
