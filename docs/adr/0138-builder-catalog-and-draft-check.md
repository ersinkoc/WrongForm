# 0138 — Builder kataloğu ve taslak denetimi

Durum: Kabul edildi

## Bağlam

Builder, tenant'ın etkin eklentilerini ve kullanıma hazır bloklarını bilmek ister. Yayın öncesi gösterilen sorunlar kayıtlı taslak revizyonuna bağlıdır.

## Karar

- Katalog veri alanlarını açıkça seçer. VLD şemaları JSON Schema olarak aktarılır. Fonksiyonların çağrı adları manifestteki ad alanını izler.
- Kapsam verilirse çalışma alanında, aksi halde tenant genelinde `forms:read` aranır. Tenant blokları güncel sürümleriyle okunur.
- Taslak denetimi saf engine ile yapı ve ifadeleri değerlendirir. Alan tipi tam tür, sürüm ve kind uyumuyla seçilir. Tipin denetim sonucu ve validator sorunları aynı listeye eklenir. Yayın hook'u yayın işleminde çalışır.

## Sonuçlar

Builder doğru şemaları ve revizyona bağlı sorun yollarını alır. Yayın servisi aynı denetim fonksiyonunu kullanabilir.
