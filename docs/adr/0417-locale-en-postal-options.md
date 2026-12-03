# ADR 0417 — İngilizce adres katkısı ve ABD posta kodları

Durum: Kabul edildi

## Bağlam

Varsayılan locale paketi temel ABD, Kanada ve Türkiye telefon kayıtlarını ve ABD/Türkiye adres biçimlerini taşıyor. ABD eyaleti yazı yerine kararlı bir posta kısaltmasıyla seçilebilmeli.

## Karar

`locale-en/us-states`, 50 eyaleti, District of Columbia’yı ve ABD yönetimindeki beş posta bölgesini seçilebilir iki harfli kodla yayımlar. Liste paketle taşınır. [USPS Publication 28 Appendix B](https://pe.usps.com/text/pub28/28apb.htm).

ABD adresinin `region` bileşeni bu kaynağa bağlanır. Adres ve İngilizce locale metinleri sunucu ile runtime girişlerinde aynı kayıt işlevinden gelir. Kanada ayrı bir adres düzeni alır. `ZZ` biçimi, özel biçimi bulunmayan ülkeler için isteğe bağlı genel alan düzenidir.

## Sonuçlar

Eyalet seçenekleri çevrimdışı çalışır ve elle girilmiş eski adres metinleri mevcut biçimlerini korur. Doldurma arayüzünün kaynak seçimi P3-T18d'de tamamlanır.
