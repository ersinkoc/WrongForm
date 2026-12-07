# ADR 0638 — Üretilen PDF'de görünür metin iste

Durum: Kabul edildi

## Bağlam

Kompakt istem dosya üretimini hızlandırdı ancak önceki denemelerde PDF'lerden okunabilir metin çıkmadı. Açık dilli bir metin haritası bazı model gramerlerinde boş nesneye dönüştü.

## Karar

Tasarım katkısı seçili dilde öneri şemasını ve tanıma dönüştürücüyü birlikte verir. İstem ayrı bir dolu başlık ve düzen alır. Dönüştürücü başlığı seçili dilde ilk gövde bloğuna taşır. Diğer metinler seçili dil anahtarını kullanır. On sentetik değerlendirmede Chromium çıktısından okunabilir metin çıkarılır.

## Sonuçlar

Boş ama teknik olarak geçerli PDF sayfaları referans kabulünü geçmez. Köklü ve çok dilli el düzenlemesi tam şemasını kullanır.
