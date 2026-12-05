# ADR 0488 — Otomatik PDF'de yanıt eklerinin önizlemesi

Durum: Kabul edildi

## Bağlam

Yanıt ekleri özel depoda tutulur. Belge servisi görüntülediği yanıtın uygun eklerini küçük resim olarak basabilir.

## Karar

Baskıdaki alan seçimi, küçük resim adaylarını da belirler. Hassas alanlar, atlanan sayfalar ve baskıdan çıkarılan dallar aday üretmez. İşçi aynı kuruluşa ve yanıta ait, temiz ve süresi dolmamış dosyayı doğrular. Dosya adı, MIME türü, bayt uzunluğu ve kayıtlı SHA-256 kontrol edilir. Küçük resim için yalnız durağan PNG kabul edilir. Görsel başına 4 MiB ve 8 milyon piksel sınırı uygulanır. İş en fazla 32 nesne ve toplam 12 MiB denetler. Gömülen görseller en fazla 16 milyon piksel taşır. Bütçe yayın ve yanıt sırasıyla ayrılır.

Görseller mevcut PDF taşımasıyla bellek içi varlık yolundan sunulur. Dosya adı ve yerelleştirilmiş boyut görüntüsü olmayan eklerde de basılır. Depodaki nesne mevcut ancak kayıtlı bütünlük kontrolü başarısızsa iş başarısız olur ve belge yayımlanmaz. JPEG, WebP ve yayın şemasına eklenen görseller sonraki printer kapsamındadır.

## Sonuçlar

PNG dosyaları PDF içinde çevrimdışı görüntülenebilir. İmza alanının öntanımlı hassasiyet işareti otomatik çıktıda da uygulanır.
