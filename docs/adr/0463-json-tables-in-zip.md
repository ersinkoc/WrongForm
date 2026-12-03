# ADR 0463 — Özel ZIP çıktısında JSON tabloları

Durum: Kabul edildi

## Bağlam

Kişisel veri erişim paketi, iç içe yanıtları JSON ve ekleri ayrı ZIP girdileri olarak saklar. Gelen kutusu ZIP çıktısı CSV kullanır.

## Karar

`exports-core/zip` mevcut `options` içinde `tableFormat: 'json'` değerini kabul eder. Bu seçim ana tablo ve devam tablolarını mevcut JSON yazıcısıyla akıtır. ZIP64 dosya ve ek yazıcısı ortaktır. Seçim verilmediğinde ana ve tekrar tabloları CSV olarak yazılır.

## Sonuçlar

Mevcut CSV, BOM ve ek sıralaması korunur. JSON seçimi yalnız ZIP tablosunun temsilini ve dosya uzantısını belirler. Eklentinin paket kilidi 0.2.0 sürümünü gösterir.
