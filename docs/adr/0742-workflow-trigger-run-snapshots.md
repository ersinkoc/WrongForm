# ADR 0742 — Tetikleme ve akış sürümü

Durum: Kabul edildi

## Bağlam

Yanıt olayları tekrar teslim edilebilir ve akış yeniden yayımlanabilir.

## Karar

Tetikleme, yanıtın kuruluşu ve formuna ait etkin yayınla eşleşir. Olaydan sonra yayımlanmış bir sürüm geçmiş olayı başlatmaz. Koşul sabit olay zamanı ve yanıt anlık görüntüsüyle okunur. Aynı çalıştırma tetikleme anahtarı tekildir. Başlangıç girdisi ve ilerletme komutu çalıştırmayla aynı işlemde yazılır.

## Sonuçlar

Arşivlenmiş veya anonim yanıtlar yeni çalıştırma başlatmaz. Başlayan çalıştırma değişmez sürümüne bağlı kalır.
