# ADR 0256 — Form kuralları ve sayfa geçişlerinin grafiği

Durum: Kabul edildi

## Bağlam

Form tasarımcıları sayfa akışını ve bir cevabın hangi ifadeleri etkilediğini tek görünümde incelemek ister.

## Karar

Grafik, motor analizinden yazılmış ifadelerin alan, sayfa ve değişken bağımlılıklarını alır. Aynı alan çiftindeki bağımlılıklar bir kenarda toplanır. Açık `next` dalları sıralarıyla gösterilir. Motorun döngü tanısı ilgili kenarları işaretler. Geçersiz ifadelerin analizi yalnız grafik için istenebilir, form motoru ve yayın denetimi katı analizi kullanır.

Düğümler deterministik katmanlara atanır. Bir döngüde kaynak sıra yerleşime başlangıç verir. Dört barycenter geçişi katman içi sırayı düzenler. SVG kenarları ve odaklanabilir HTML düğmeleri aynı koordinatları kullanır.

## Sonuçlar

Tasarımcı grafikten alanı veya sayfayı açabilir. Grafik taslak işlemi üretmez. 200 düğüm ve çaprazlama karşılaştırması otomatik denetlenir.
