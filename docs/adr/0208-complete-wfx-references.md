# 0208 — WFX alan ve işlevlerini menüden ekle

Durum: Kabul edildi

## Bağlam

Form sahibi ifade yazarken veri anahtarlarını ve etkin işlev imzalarını ayrı bir ekrandan kopyalamamalıdır.

## Karar

- İfade menüsü formun kök kapsamındaki alanları görünen etiket ve kararlı anahtarla, etkin işlevleri imzayla, yaygın bağlamları kendi yollarıyla listeler.
- Düğme seçim veya imleç konumuna ekler. `Ctrl+Space` o konumdaki anahtarı tamamlar. İşlev çağrısında mevcut parantez korunur, yeni parametreli çağrıda imleç içine yerleşir.
- Seçimden sonra odak yerel metin denetimine döner. İfade normal kaydetme ve motor doğrulamasından geçer.

## Sonuçlar

Kural yazarken form veri anahtarları ve çalışan işlevler doğrudan seçilebilir. Referansa göre tuval vurgusu ve iç repeat kapsamı ayrı işlerde ele alınır.
