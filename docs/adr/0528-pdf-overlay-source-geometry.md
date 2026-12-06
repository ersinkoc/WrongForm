# ADR 0528 — PDF yerleşim kaynağı ve sayfa geometrisi

Durum: Kabul edildi

## Bağlam

Yüklenen bir PDF'in sayfa dönüşü ve kırpma alanı, ekranda görülen koordinatlarla dosyanın çizim koordinatlarını ayırabilir.

## Karar

Kaynak PDF uzantıyla değil, içeriğiyle açılır. 20 MiB, 50 sayfa ve şifresiz belge sınırı uygulanır. Yerleşim modelinin indeksi sıfır tabanlıdır. Koordinatlar, görünür kırpma alanının döndürülmüş sol alt köşesine göre puan cinsindendir. PDF sayfa kutuları ve kullanıcı birimi, yerleştirme koduna ayrı geometri olarak taşınır.

## Sonuçlar

Tasarım kaydı sayfa dışında ve geçersiz koordinat alamaz. Önizleme ve doldurma aynı ölçüleri kullanabilir.
