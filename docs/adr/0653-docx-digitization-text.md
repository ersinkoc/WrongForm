# ADR 0653 — DOCX dijitalleştirmesini görünür ana metinle sınırla

Durum: Kabul edildi

## Bağlam

Word formu, PDF veya tarama göndermeden paragraflar ve tablo hücreleri üzerinden okunabilmelidir.

## Karar

8 MiB arşivden yalnız `word/document.xml` girdisi, 2 MiB açılmış boyut ve CRC doğrulamasıyla okunur. WordprocessingML ad alanları kullanılır. DTD, harici parçalar, çizimler, gizli alan kodları ve silinen metin işlenmez. Görünür paragraflar ve tablo satırları en çok 64 KiB UTF-8 metin verir. XML sözdizimi için çalışma alanında kilitli `saxes` sürümü kullanılır. Dağıtım ilgili ISC bildirimini sunucu paketiyle taşır. [saxes 6.0.0 lisans metni](https://github.com/lddubeau/saxes/blob/v6.0.0/LICENSE)

## Sonuçlar

Metin işine ham arşiv ve görsel gönderilmez. DOCX sayfa geometrisi üretmez. Yükleme ve öneri mevcut özel çalışma alanı ile iş izinlerini kullanır.
