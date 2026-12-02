# ADR 0248 — Ayarlanabilir yerel çizim alanı

Durum: Kabul edildi

## Bağlam

Form tasarımcıları şema, açıklama veya işaretleme için imzadan ayrı bir çizim alanı ekler. Çizim yüzeyi mobilde ölçüsünü korur ve klavye ile kullanılabilir.

## Karar

Çizim alanı imza katkısının çizgi yüzeyini ve PNG kaydını kullanır. Yerleşim ayarları çıktı tuvalinin genişliğini ve yüksekliğini belirler. Yerel form oturumunda erişilen bir artalan dosyası çizimin altında gösterilir ve kaydedilen görsele eklenir. Arşiv şemasında artalan FileRef olarak tutulur. Kalıcı varlık seçimi Faz 3 dosya servisine bağlanır.

## Sonuçlar

Düzenleme sırasında iptal mevcut cevabı korur. Son çizgi ve tuval temizliği kayıt öncesi çalışır. Kayıtlı küçük resim form akışında sayfalar arası dönüşte görünür.
