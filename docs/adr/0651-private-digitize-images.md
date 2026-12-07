# ADR 0651 — Taranmış görüntüleri özel çalışma alanında tut

Durum: Kabul edildi

## Bağlam

Taranmış kağıt her zaman PDF olarak gelmez. PNG, JPEG ve WebP biçimlerinin özel çalışma alanı kapsamı aynı olmalıdır.

## Karar

PNG, JPEG ve WebP, mevcut görüntü sınırı, tür tanıma ve üstveri temizleme akışına verilir. 8 MiB sınırı yükleme başına uygulanır. Dosya özel depoda çalışma alanı kimliğine bağlanır ve kurulumun dosya taramasından geçer.

## Sonuçlar

İş yalnız temiz görüntüleri seçilen sırada işler. Açık API, depolama anahtarını veya ham kaynağı döndürmez.
