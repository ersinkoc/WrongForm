# 0188 — Birden fazla seçenek için onay kutuları

Durum: Kabul edildi

## Bağlam

Tek seçim ve seçenek düzenleme hazır. Bir soruda birden fazla geçerli seçeneğin işaretlenmesi de gerekir.

## Karar

- `core-fields/checkboxes` ortak statik seçenekleri kullanır. Radix onay kutuları seçilen benzersiz değerleri sırasıyla saklar. Geniş yerleşimde bir ila dört kolon, dar yerleşimde tek kolon gösterilir.
- İsteğe bağlı alan boş kalabilir. Dolu seçimde alt ve üst sayı sınırları doğrulanır. Üst sınıra ulaşıldığında işaretlenmemiş seçenekler bekler, seçili seçenekler kaldırılabilir.
- Dışa aktarım tek hücrede JSON dizi metni kullanır. Form ayarları mevcut seçenek düzenleyicisi üzerinden kaydedilir.

## Sonuçlar

Klavye, mobil görünüm ve sunucu doğrulaması aynı çoklu değer sözleşmesini kullanır.
