# ADR 0253 — Form içeriğinde yerel görsel önizlemesi

Durum: Kabul edildi

## Bağlam

Form tasarımcıları cevap alanı eklemeden bir görseli yerleştirmeyi ve erişilebilir açıklamasını çevirmeyi ister.

## Karar

Görsel bloğu isteğe bağlı bir opak dosya kimliği, yerelleştirilmiş alternatif metin ve başlangıç, orta veya bitiş hizası taşır. Bir yerel kopya varsa host bunu Blob olarak çözümler. Renderer resmi oranını koruyarak ortak önizleme tuvaline çizer. Boş alternatif metin dekoratif görseller içindir.

Host'un çözemediği görsel için tasarımda ve salt okunur görünümde açıklama gösterilir. Doldurma kipinde çözülemeyen görsel için içerik gösterilmez. Dosya kimliği URL olarak yorumlanmaz.

## Sonuçlar

Form şeması görselin baytlarını taşımaz. Özel dosya seçici ve yetkilendirilmiş dosya çözümleme P3-T05 ile bağlanır.
