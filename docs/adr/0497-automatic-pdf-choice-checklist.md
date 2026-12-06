# ADR 0497 — Otomatik PDF'de onay kutusu listesi

Durum: Kabul edildi

## Bağlam

Çoklu seçimin PDF çıktısı varsayılan olarak seçilen yanıtları gösterir. Bazı belgelerde sunulan tüm seçenekler ve seçili durumları görünür olmalıdır.

## Karar

Yayındaki isteğe bağlı `print.showAllOptions` kapalı başlar. Açıldığında `core-fields/checkboxes`, baskı modelindeki çözülmüş seçenekleri yayın sırasıyla ve yanıt dilindeki etiketleriyle doğrulanmış bir listeye çevirir. Statik seçenekler motorun listesi yoksa yayımlanmış özelliklerden alınabilir. Motor boş liste döndürdüğünde veya uzak seçenekler elde yoksa mevcut metin yolu kullanılır. Bir yanıt yoksa boş alan ayarı uygulanır.

## Sonuçlar

Renderer seçili durumu yazı tipi glifine bağlı olmayan bir kutuyla işaretler. Etiket metni React ile kaçışlanır. Gizli ve hassas alanlar liste katkısına ulaşmaz.
