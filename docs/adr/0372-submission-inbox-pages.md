# ADR 0372 — Yanıt listesi sayfaları ve kolon önizlemeleri

Durum: Kabul edildi

## Bağlam

Yanıt listesi, çalışma alanı izinleriyle sunulur. Büyük alan değerleri ve arka arkaya aynı zamana sahip yanıtlar akıcı sayfalama gerektirir.

## Karar

Liste geçerli form yayınının alan kataloğunu ve yanıt özeti döner. Sorgu parametreleri ortak filtre sözleşmesini taşır. İmleç aynı form, filtre, sıra ve yayına bağlıdır ve yalnız yanıt kimliğiyle konumu taşır. PostgreSQL, imleç satırının sıralama değerlerini aynı sorguda okur. Geçersiz bağlamdaki imleç doğrulama hatası verir. Artık bulunamayan imleç konumu boş sayfayla biter.

Seçilen değer kolonları JSON önizlemesi olarak döner. Bir hücre 2 KiB, bir satırın hücre önizlemeleri 16 KiB bütçelidir. Bütçe dışı kolonların anahtarı `truncatedColumns` listesinde gösterilir. Ayrıntı kendi yayınındaki değerleri taşır.

## Sonuçlar

Liste yanıtı ve imleç boyutu sınırlıdır. Sayfalar aynı zaman ve sıralama değerlerinde yanıt kimliğiyle kararlı ilerler.
