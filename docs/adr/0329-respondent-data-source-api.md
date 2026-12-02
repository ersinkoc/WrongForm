# ADR 0329 — Alan seçeneklerini yayındaki kaynaktan al

Durum: Kabul edildi

## Bağlam

Seçenek kaynakları, formda girilen yanıtlardan hesaplanan parametreler alabilir. Dolduranın bağlantısı yalnız yayımlanmış kullanımına yetki verir.

## Karar

Eklenti seçenekleri `POST /api/public/v1/sessions/:id/data-sources/:pluginId/:sourceName` ile alınır. Alan yolu ve parametreler JSON gövdede gönderilir. Kaynak kimliği, alanın yayınlanmış `optionsSource` ayarıyla eşleşir. Parametre adları ayardan, değer doğrulaması eklenti şemasından gelir. Yayın denetimi kaynağı tanır ve eklenti sürümünü kilide ekler.

Yalnız geçerli bearer ve tenant için etkin, hazır, kilitli sürümdeki katkı çalıştırılır. Kaynak çağrısının üst sınırı 5 saniyedir. IP ve oturum sınırları uzak doğrulama ile ortak kullanılır. Yanıt 1.000 benzersiz seçeneği ve 256 KiB UTF-8 boyutunu geçemez. Yetkili yanıt önbellekte saklanmaz.

## Sonuçlar

Form girdileri URL'ye girmez. Dataset erişimi ve statik varlık önbelleği kendi veri sözleşmelerini kullanır.
