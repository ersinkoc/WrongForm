# ADR 1684: Metin, sayı ve çift ölçek matrisleri

Durum: Kabul edildi

## Bağlam

`core-fields/matrix` hücrede yalnız seçim tutar. Anketlerde metin ve sayı hücreleri, iki ölçekli satırlar, sütun başlıklı yerleşim ve hazır ölçekler gerekir (issue #6).

## Karar

- `matrix-text`, `matrix-number` ve `matrix-dual` ayrı tiplerdir. `matrix` değerine hücre türü eklemek kuralların ve dışa aktarmanın tipini bozardı.
- Metin ve sayı matrisi yalnız yanıtlanan hücreleri saklar. Sınırlar ve zorunluluk satırda tanımlanır. Satır ve sütun koşulları ADR 1682 ile aynı çalışır.
- Çift ölçekte yanıt `{ first, second }` olur. Ölçekler ayrı sütun listeleri kullanır. Bir ölçeği eksik satır istemcide ve sunucuda hata verir. Hiç yanıtlanmayan satır serbesttir.
- `layout` yalnız görünümü değiştirir. Sütun başlıklı seçim matrisinde satırın tek yanıtı kuralı sürer, yerel radyo düğmeleri kartlar arasında aynı adı paylaşır.
- Alan baskısı tablosu isteğe bağlı `columns` alır. Başlık satırı her sayfada yinelenir.
- Düzenleyici sütun listesine 1-5, 1-10, evet/hayır/kararsızım ve arttı/aynı/azaldı ölçeklerini tek tıkla yazar. Etiketler Türkçe, İngilizce, Almanca ve Estoncadır.

## Sonuçlar

- Yeni tiplerde en çok 100 satır ve 20 sütun vardır. Anahtarlar harf, rakam, `-` ve `_` içerir, böylece kolon adları karışmaz.
- Çift ölçekte sütun koşulu ve sütun başlıklı yerleşim yoktur.
